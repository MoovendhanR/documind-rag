import { toVector, type Queryable } from '../db';

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  page: number | null;
  content: string;
  score: number;
  /** Cosine similarity to the question (0 when the chunk was found by keyword search only). */
  similarity: number;
}

export interface RetrieveOptions {
  tenantId: string;
  queryEmbedding: number[];
  queryText: string;
  limit?: number;
  documentIds?: string[];
}

// Hybrid search: the 20 nearest chunks by vector distance and the 20 best keyword matches are
// merged with Reciprocal Rank Fusion (score = sum of 1 / (60 + rank)). Keyword search catches exact
// terms such as IDs and names that embeddings can miss; vectors catch paraphrases.
const HYBRID_SQL = /* sql */ `
with vec as (
  select c.id,
         row_number() over (order by c.embedding <=> $1::vector) as rank,
         1 - (c.embedding <=> $1::vector) as similarity
  from chunks c
  where c.tenant_id = $2
    and ($4::text is null or c.document_id = any (string_to_array($4::text, ',')::uuid[]))
  order by c.embedding <=> $1::vector
  limit 20
),
txt as (
  select c.id, row_number() over (order by ts_rank_cd(c.tsv, q) desc) as rank
  from chunks c, websearch_to_tsquery('english', $3) q
  where c.tenant_id = $2
    and c.tsv @@ q
    and ($4::text is null or c.document_id = any (string_to_array($4::text, ',')::uuid[]))
  order by ts_rank_cd(c.tsv, q) desc
  limit 20
),
fused as (
  select id, sum(1.0 / (60 + rank))::float8 as score
  from (select id, rank from vec union all select id, rank from txt) ranked
  group by id
)
select c.id as chunk_id, c.document_id, d.title as document_title, c.page, c.content,
       f.score, coalesce(v.similarity, 0)::float8 as similarity
from fused f
join chunks c on c.id = f.id
join documents d on d.id = c.document_id and d.status = 'ready'
left join vec v on v.id = f.id
order by f.score desc
limit $5`;

/** Must run inside withTenant(), so Row-Level Security also applies. */
export async function retrieve(q: Queryable, opts: RetrieveOptions): Promise<RetrievedChunk[]> {
  const { rows } = await q.query<{
    chunk_id: string;
    document_id: string;
    document_title: string;
    page: number | null;
    content: string;
    score: number;
    similarity: number;
  }>(HYBRID_SQL, [
    toVector(opts.queryEmbedding),
    opts.tenantId,
    opts.queryText,
    opts.documentIds?.length ? opts.documentIds.join(',') : null,
    opts.limit ?? 6,
  ]);
  return rows.map((r) => ({
    chunkId: r.chunk_id,
    documentId: r.document_id,
    documentTitle: r.document_title,
    page: r.page,
    content: r.content,
    score: Number(r.score),
    similarity: Number(r.similarity),
  }));
}
