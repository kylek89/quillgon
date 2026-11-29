import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

const windowsSpeech = [
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$speaker=New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$memory=New-Object System.IO.MemoryStream',
  'try {',
  '  $words=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))',
  '  $speaker.SetOutputToWaveStream($memory)',
  '  $speaker.Speak($words)',
  '  $speaker.SetOutputToNull()',
  '  $wave=$memory.ToArray()',
  '  [Console]::OpenStandardOutput().Write($wave,0,$wave.Length)',
  '} finally {$speaker.Dispose(); $memory.Dispose()}',
].join('\n');
function run(binary:string,args:string[],input:string) {
  return new Promise<Buffer>((resolve,reject) => {
    const child=execFile(binary,args,{encoding:'buffer',timeout:45000,maxBuffer:10*1024*1024,windowsHide:true},(e,output) => {
      if (e) reject(new Error('Local speech synthesis failed. Check that a system speech voice is installed.'));
      else resolve(output);
    });
    child.stdin?.on('error',() => {});child.stdin?.end(input);
  });
}
export async function synthesizeLocal(raw:unknown) {
  const { text }=z.object({text:z.string().trim().min(1).max(600)}).parse(raw);
  let bytes:Buffer,engine:string;
  if (process.platform==='win32') {
    engine='Windows speech';bytes=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(windowsSpeech,'utf16le').toString('base64')],Buffer.from(text,'utf8').toString('base64'));
  } else if (process.platform==='darwin') {
    engine='macOS speech';const folder=await fs.mkdtemp(path.join(os.tmpdir(),'quillgon-voice-'));
    try {const out=path.join(folder,'passage.wav');await run('/usr/bin/say',['-o',out,'--file-format=WAVE','--data-format=LEI16@22050','-f','-'],text);bytes=await fs.readFile(out);}
    finally {await fs.rm(folder,{recursive:true,force:true});}
  } else {
    engine='eSpeak NG';bytes=await run('espeak-ng',['--stdout','--stdin'],text);
  }
  if (bytes.length < 44 || bytes.toString('ascii',0,4)!=='RIFF' || bytes.toString('ascii',8,12)!=='WAVE') throw new Error('The local voice returned invalid audio.');
  // Streaming synthesizers can leave provisional chunk lengths; the response is now complete.
  bytes.writeUInt32LE(bytes.length-8,4);
  for (let off=12;off+8<=bytes.length;) {
    if (bytes.toString('ascii',off,off+4)==='data') {bytes.writeUInt32LE(bytes.length-off-8,off+4);break;}
    const length=bytes.readUInt32LE(off+4);off+=8+length+(length%2);
  }
  return {engine,audio:bytes.toString('base64')};
}
