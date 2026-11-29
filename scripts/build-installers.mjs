import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const stage = join(root, `deliverables/WASH-v${version}-${process.platform}-${process.arch}`);
await access(join(stage, 'package.json')); // Build the portable payload first.
let program, args;
if (process.platform === 'win32') {
  const candidates = [process.env.WASH_ISCC, 'C:/Program Files (x86)/Inno Setup 6/ISCC.exe', 'C:/Program Files/Inno Setup 6/ISCC.exe'].filter(Boolean);
  for (const path of candidates) if (await access(path).then(() => true, () => false)) { program = path; break; }
  program ??= 'ISCC.exe';
  args = [`/DAppVersion=${version}`, `/DSourceDir=${stage}`, `/O${join(root, 'deliverables')}`, join(root, 'packaging/windows/WASH.iss')];
} else if (process.platform === 'linux' && process.arch === 'x64') {
  program = process.env.WASH_PACKAGE_PYTHON ?? 'python3';
  args = [join(root, 'scripts/package-linux.py')];
} else throw new Error('Native installers currently target Windows x64 and Linux x64.');
const result = spawnSync(program, args, { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const outputs = process.platform === 'win32'
  ? [`WASH-v${version}-windows-x64-setup.exe`]
  : [`wash-ssh_${version}_amd64.deb`, `wash-ssh-${version}-1.x86_64.rpm`, `WASH-v${version}-linux-x86_64.AppImage`];
for (const name of outputs) {
  const digest = createHash('sha256').update(await readFile(join(root, 'deliverables', name))).digest('hex');
  await writeFile(join(root, 'deliverables', `${name}.sha256`), `${digest}  ${name}\n`);
  console.log(`Built ${name} · SHA256 ${digest}`);
}
