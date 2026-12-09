import 'dotenv/config';
import { loadConfig } from '../config';
import { openDb } from './index';
import { migrate } from './migrate';

const db = await openDb(loadConfig());
const applied = await migrate(db);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
await db.close();
