// Masks personal data before text is stored in logs, embedded, or sent to an LLM provider.
// Order matters: 13–16 digit card numbers go first, or their first 12 digits would look like an Aadhaar number.
const RULES: [RegExp, string][] = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]'],
  [/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN]'],
  [/\b(?:\d[ -]?){12,15}\d\b/g, '[CARD]'],
  [/\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g, '[AADHAAR]'],
  [/(?:\+91[ -]?)?\b[6-9]\d{9}\b/g, '[PHONE]'],
];

export function redactPii(text: string): string {
  return RULES.reduce((out, [pattern, label]) => out.replace(pattern, label), text);
}
