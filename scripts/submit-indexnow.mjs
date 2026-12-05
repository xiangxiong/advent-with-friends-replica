import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'https://adventwithfriends.team';
const endpoint = 'https://api.indexnow.org/indexnow';
const dryRun = process.argv.includes('--dry-run');

const files = (await fs.readdir(path.join(root, 'public')))
  .filter(name => /^[a-f0-9]{32}\.txt$/.test(name));
assert.equal(files.length, 1, 'Keep one published IndexNow ownership file.');
const key = (await fs.readFile(path.join(root, 'public', files[0]), 'utf8')).trim();
assert.equal(files[0], `${key}.txt`, 'Ownership file and contents must match.');
const sitemap = await fs.readFile(path.join(root, 'public/sitemap.xml'), 'utf8');
const urlList = [...new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].trim()))];
assert(urlList.length > 0 && urlList.length <= 10_000);
for (const value of urlList) {
  const url = new URL(value);
  assert.equal(url.origin, origin, 'Submit only the formal domain.');
  assert(!url.search && !url.hash, 'Do not submit private query or owner links.');
  assert(!['/calendar', '/code'].includes(url.pathname));
  assert(!url.pathname.startsWith('/_'));
}

const keyLocation = `${origin}/${files[0]}`;
if (dryRun) {
  console.log(JSON.stringify({ dryRun: true, site: origin, endpoint, urlCount: urlList.length, privateUrlsExcluded: true }));
} else {
  const ownership = await fetch(keyLocation, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  assert.equal(ownership.status, 200, 'Publish the ownership file before submitting.');
  assert.equal((await ownership.text()).trim(), key, 'The live ownership file must match.');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: new URL(origin).hostname, key, keyLocation, urlList }),
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  });
  const responseBody = await response.text();
  const receipt = {
    submittedAt: new Date().toISOString(), site: origin, endpoint,
    urlCount: urlList.length, urls: urlList, keyVerified: true,
    httpStatus: response.status, responseBody,
    accepted: response.status === 200 || response.status === 202,
    keyValidationPending: response.status === 202,
    note: 'Receipt confirms URL submission, not crawling or indexing.',
  };
  await fs.mkdir(path.join(root, 'analysis'), { recursive: true });
  await fs.writeFile(path.join(root, 'analysis/bing-submission.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({ site: origin, urlCount: urlList.length, httpStatus: response.status, accepted: receipt.accepted, keyValidationPending: receipt.keyValidationPending, responseBody }));
  if (!receipt.accepted) process.exitCode = 1;
}
