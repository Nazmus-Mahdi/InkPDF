// Removes a test's temporary folder. On Windows the app's helper processes can hold files for a
// moment after it closed, so this waits for them; a folder left behind must not fail a passing run.
import fs from 'node:fs';

export async function removeWork(dir) {
  for (let i = 0; ; i++) {
    try {
      return fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      if (i === 25) return console.log(`Left behind: ${dir} (${err.code})`);
      await new Promise(r => setTimeout(r, 200));
    }
  }
}
