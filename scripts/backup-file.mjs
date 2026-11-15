// SPDX-License-Identifier: Apache-2.0
import { encrypt, decrypt, sha256 } from './backup-crypto.mjs';
const [action, input, output, ...extra] = process.argv.slice(2);
try {
  if (!['seal', 'open'].includes(action) || !input || !output || extra.length)
    throw new Error('Cách dùng: node scripts/backup-file.mjs seal|open INPUT NEW_OUTPUT');
  const passphrase = process.env.SIROCCO_BACKUP_PASSPHRASE;
  if (action === 'seal') await encrypt(input, output, passphrase);
  else await decrypt(input, output, passphrase);
  console.log(JSON.stringify({ status: 'passed', action, sha256: await sha256(output) }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
