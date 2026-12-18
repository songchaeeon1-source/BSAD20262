import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';

const html = readFileSync(new URL('../client.html', import.meta.url), 'utf8');
const source = html.match(/async function deriveCustomCode\(secret\)\s*\{[\s\S]*?\n      \}/)?.[0];
assert.ok(source, 'password derivation function exists');

const derive = new Function('crypto', 'TextEncoder', 'btoa', `${source}; return deriveCustomCode`)(webcrypto, TextEncoder, btoa);
await assert.rejects(derive('abcd'), /5~64/);
const token = await derive('abcde');
assert.match(token, /^[A-Za-z0-9_-]{22}$/);
assert.equal(await derive('abcde'), token, 'same password opens the same record');
assert.ok(html.includes('id="codeFeedbackDialog"'), 'feedback dialog exists');
assert.ok(html.includes("codeFeedback('패스워드 설정 완료'"), 'success opens the dialog');
console.log('Password checks passed: 4 rejected, 5 accepted, stable record key, result dialog');

