const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createVoice,neuralConfig,splitText,parseWav,buildWav}=require('./voice');
const {dispatch,setVoice}=require('./server');

// A 16-bit mono PCM WAV with `samples` samples; `lie` writes a placeholder length like streamed files do.
function wav(samples,rate=24000,lie){
 const part={rate,channels:1,pcm:Buffer.alloc(samples*2,1)},b=buildWav([part]);
 if(lie!==undefined){b.writeUInt32LE(lie,4);b.writeUInt32LE(lie,40);}
 return b;
}
const config={url:'https://voice.example/v1',key:'SECRET-KEY-VALUE',model:'m1',voice:'sage'};
function provider(reply){
 const calls=[];
 const fetchImpl=async(url,init)=>{calls.push({url,headers:init.headers,body:JSON.parse(init.body)});return reply(calls.length);};
 return {calls,fetchImpl};
}
const ok=buffer=>({ok:true,status:200,arrayBuffer:async()=>buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.length)});

(async()=>{
 // Configuration: all four values or nothing; https only (localhost allowed for a local voice server).
 assert.equal(neuralConfig({}),null);
 assert.equal(neuralConfig({CLARENZA_TTS_URL:'https://x/v1',CLARENZA_TTS_KEY:'k',CLARENZA_TTS_MODEL:'m'}),null);
 assert.equal(neuralConfig({CLARENZA_TTS_URL:'https://x/v1/',CLARENZA_TTS_KEY:'k',CLARENZA_TTS_MODEL:'m',CLARENZA_TTS_VOICE:'v'}).url,'https://x/v1');
 assert.ok(neuralConfig({CLARENZA_TTS_URL:'http://127.0.0.1:8880/v1',CLARENZA_TTS_KEY:'k',CLARENZA_TTS_MODEL:'m',CLARENZA_TTS_VOICE:'v'}));
 assert.throws(()=>neuralConfig({CLARENZA_TTS_URL:'http://voice.example/v1',CLARENZA_TTS_KEY:'k',CLARENZA_TTS_MODEL:'m',CLARENZA_TTS_VOICE:'v'}),/https/);

 // Splitting: sentence boundaries, nothing lost, nothing over the limit.
 const long=Array.from({length:60},(_,i)=>'Sentence number '+i+' explains one idea about circuits.').join(' ');
 const pieces=splitText(long,400);
 assert.ok(pieces.length>1&&pieces.every(p=>p.length<=400&&/[.]$/.test(p)));
 assert.equal(pieces.join(' '),long);
 assert.deepEqual(splitText('Short.',400),['Short.']);
 const unbroken=splitText('x'.repeat(950),400);assert.deepEqual(unbroken.map(p=>p.length),[400,400,150]);

 // WAV handling: placeholder lengths from streamed audio, odd trailing byte, and rejects.
 assert.equal(parseWav(wav(100)).pcm.length,200);
 assert.equal(parseWav(wav(100,24000,0xFFFFFFFF)).pcm.length,200);
 assert.equal(parseWav(wav(100,24000,0)).pcm.length,200);
 assert.equal(parseWav(Buffer.concat([wav(100,24000,0xFFFFFFFF),Buffer.alloc(1)])).pcm.length,200);
 assert.throws(()=>parseWav(Buffer.from('not audio at all, just some text that is long enough to check')),/WAV/);
 assert.throws(()=>parseWav(wav(0)),/WAV|empty/);
 const eight=wav(100);eight.writeUInt16LE(8,34);assert.throws(()=>parseWav(eight),/16-bit/);
 const joined=parseWav(buildWav([parseWav(wav(100)),parseWav(wav(50))]));
 assert.equal(joined.pcm.length,200+100+24000*0.25*2);assert.equal(joined.rate,24000);
 assert.throws(()=>buildWav([parseWav(wav(10,24000)),parseWav(wav(10,22050))]),/different formats/);

 const cacheDir=fs.mkdtempSync(path.join(os.tmpdir(),'clarenza-voice-test-'));
 const logs=[];const log=m=>logs.push(m);
 const windows=async()=>wav(10,22050);
 try{
  // One request, correct shape, canonical output, then a cache hit with no second request.
  let p=provider(()=>ok(wav(100,24000,0xFFFFFFFF)));
  let speak=createVoice({windows,config,cacheDir,fetchImpl:p.fetchImpl,log});
  let r=await speak('A closed switch completes the circuit.',1);
  assert.equal(r.provider,'neural');assert.equal(r.voice,'sage');assert.equal(r.cached,false);
  assert.equal(p.calls.length,1);assert.equal(p.calls[0].url,'https://voice.example/v1/audio/speech');
  assert.deepEqual(p.calls[0].body,{model:'m1',voice:'sage',input:'A closed switch completes the circuit.',response_format:'wav',speed:1.15});
  assert.equal(p.calls[0].headers.Authorization,'Bearer SECRET-KEY-VALUE');
  assert.equal(r.wav.readUInt32LE(40),200);assert.equal(r.wav.readUInt32LE(4),236);
  r=await speak('A closed switch completes the circuit.',1);
  assert.equal(r.cached,true);assert.equal(p.calls.length,1,'cached passage is not requested again');
  await speak('A closed switch completes the circuit.',0);assert.equal(p.calls.length,2,'a different speed is a different recording');
  assert.equal(fs.readdirSync(cacheDir).filter(f=>f.endsWith('.tmp')).length,0);

  // Long narration: several requests, one joined recording.
  p=provider(()=>ok(wav(100)));
  speak=createVoice({windows,config,cacheDir,fetchImpl:p.fetchImpl,log});
  r=await speak(long,0);
  assert.ok(p.calls.length>1);assert.equal(p.calls.map(c=>c.body.input).join(' '),long);
  assert.equal(parseWav(r.wav).pcm.length,p.calls.length*200+(p.calls.length-1)*12000);

  // Failure: fall back to the Windows voice, say so, cache nothing, and never log the key or the text.
  for(const reply of [()=>({ok:false,status:401}),()=>ok(Buffer.from('{"error":"this is json, not audio, and long enough to parse"}')),()=>{const e=new Error('The operation timed out');e.name='TimeoutError';throw e;}]){
   p=provider(reply);const before=fs.readdirSync(cacheDir).length;
   speak=createVoice({windows,config,cacheDir,fetchImpl:p.fetchImpl,log});
   r=await speak('Private narration text about batteries.',0);
   assert.equal(r.provider,'windows');assert.equal(r.fallback,true);assert.equal(parseWav(r.wav).rate,22050);
   assert.equal(fs.readdirSync(cacheDir).length,before,'failed audio is not cached');
  }
  assert.equal(logs.length,3);
  assert.ok(logs.every(m=>!m.includes('SECRET-KEY-VALUE')&&!m.includes('batteries')),'logs carry no key and no narration text');
  // No local voice to fall back to: a clear error, not silence.
  speak=createVoice({windows:null,config,cacheDir,fetchImpl:provider(()=>({ok:false,status:500})).fetchImpl,log});
  await assert.rejects(()=>speak('Text.',0),/unavailable/);
  // Nothing configured: Windows voice, no request.
  p=provider(()=>ok(wav(100)));
  r=await createVoice({windows,config:null,cacheDir,fetchImpl:p.fetchImpl,log})('Text.',0);
  assert.equal(r.provider,'windows');assert.equal(r.fallback,undefined);assert.equal(p.calls.length,0);
  await assert.rejects(()=>createVoice({windows:null,config:null,cacheDir,log})('Text.',0),/Narration needs/);

  // Through the service route: same {wav} contract Unity reads, plus which voice was used.
  setVoice(createVoice({windows,config,cacheDir,fetchImpl:provider(()=>ok(wav(100))).fetchImpl,log}));
  const out=await dispatch('/speech',{text:'Route check.',rate:0});
  assert.equal(out.provider,'neural');assert.equal(out.fallback,false);
  assert.equal(Buffer.from(out.wav,'base64').subarray(0,4).toString(),'RIFF');
  await assert.rejects(()=>dispatch('/speech',{text:'',rate:0}),/Speech text/);
  await assert.rejects(()=>dispatch('/speech',{text:'x',rate:3}),/rate/);
 }finally{fs.rmSync(cacheDir,{recursive:true,force:true});}
 console.log('VOICE_TESTS_PASSED: stubbed provider only. Request shape, cache, long-text join, streamed WAV headers, fallback, no key or text in logs. No paid call, no real voice heard.');
})().catch(e=>{console.error(e);process.exitCode=1;});
