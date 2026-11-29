import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

// Release assets and their SHA-256 digests from git-for-windows/git.
const release = '2.56.1';
const archives = {
  x64: ['64-bit', '4a92850b6e917da4fd010669b614b55dccf5b0ec333a534cc4be4700dfefdafd'],
  arm64: ['arm64', '96571e442e90523a90e5fd8661b4c4e43bc192910f3c6db938816e6955b4cc8c'],
};
const digest = data => createHash('sha256').update(data).digest('hex');
async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Download failed for ' + url + ' (' + response.status + ')');
  return Buffer.from(await response.arrayBuffer());
}

async function verified(cache,name,url,expected) {
  const file=path.join(cache,name);
  if (fs.existsSync(file) && digest(fs.readFileSync(file))===expected) return file;
  const bytes=await download(url);
  if (digest(bytes)!==expected) throw new Error(name + ' checksum mismatch.');
  fs.writeFileSync(file,bytes);
  return file;
}
async function stageRecognizer(runtime,cache) {
  const speech=path.join(runtime,'speech');
  fs.mkdirSync(speech,{recursive:true});
  const cliDigest='ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b';
  const modelDigest='921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f';
  const cliUrl='https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip';
  const modelUrl='https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny.en.bin';
  const archive=await verified(cache,'whisper-b5907-x64.zip',cliUrl,cliDigest);
  execFileSync('tar.exe',['-xf',archive,'-C',speech,'--strip-components','1','Release/whisper-cli.exe','Release/whisper.dll','Release/ggml*.dll']);
  fs.copyFileSync(await verified(cache,'ggml-tiny.en.bin',modelUrl,modelDigest),path.join(speech,'ggml-tiny.en.bin'));
  for (const [file,url] of [
    ['whisper.cpp-LICENSE.txt','https://raw.githubusercontent.com/ggml-org/whisper.cpp/5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec/LICENSE'],
    ['Whisper-model-LICENSE.txt','https://raw.githubusercontent.com/openai/whisper/86098128c0b4f24f0e2aa2994de830614b474227/LICENSE'],
  ]) fs.writeFileSync(path.join(speech,file),await download(url));
  return {cliUrl,cliDigest,modelUrl,modelDigest};
}
export async function stageWindowsRuntime(serverDir) {
  const archive = archives[process.arch];
  if (!archive) throw new Error('Unsupported Windows runtime architecture: ' + process.arch);
  const [arch, expected] = archive;
  const name = 'MinGit-' + release + '-' + arch + '.zip';
  const url = 'https://github.com/git-for-windows/git/releases/download/v' + release + '.windows.1/' + name;
  const cache = path.join(os.tmpdir(), 'quillgon-build-cache');
  fs.mkdirSync(cache, { recursive: true });
  const zip = await verified(cache,name,url,expected);
  const runtime = path.join(serverDir, 'runtime'), git = path.join(runtime, 'git');
  fs.mkdirSync(git, { recursive: true });
  execFileSync('tar.exe', ['-xf', zip, '-C', git]);
  const node = path.join(runtime, 'node.exe');
  fs.copyFileSync(process.execPath, node);
  const license = path.join(path.dirname(process.execPath), 'LICENSE');
  fs.writeFileSync(path.join(runtime, 'Node-LICENSE.txt'), fs.existsSync(license) ? fs.readFileSync(license) :
    await download('https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE'));
  const gitVersion = execFileSync(path.join(git, 'cmd', 'git.exe'), ['--version'], { encoding: 'utf8' }).trim();
  const speech = process.arch === 'x64' ? await stageRecognizer(runtime,cache) : null;
  fs.writeFileSync(path.join(runtime, 'manifest.json'), JSON.stringify({ node: process.version, nodeSha256: digest(fs.readFileSync(node)), abi: process.versions.modules, gitVersion, gitArchive: url, gitSha256: expected,speech }, null, 2));
  return node;
}
