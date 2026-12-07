/* Sequential original-payload loader. One assembly buffer and one verified part
 * per payload; previous part references are released before fetching the next. */
(async function(){
  const panel=document.createElement('div');panel.id='payload-loader';
  panel.style.cssText='position:fixed;left:50%;top:32%;transform:translateX(-50%);width:min(85vw,460px);padding:20px;background:#202020;color:#fff;border:1px solid #666;border-radius:10px;z-index:20;font:15px/1.5 sans-serif';
  const status=document.createElement('div'),bar=document.createElement('progress'),detail=document.createElement('div');
  status.textContent='Loading original My Talking Tom…';bar.max=1;bar.value=0;bar.style.width='100%';detail.style.fontSize='12px';panel.append(status,bar,detail);document.body.append(panel);
  let total=0,verified=0,bootstrapTimeout=null;
  Module.payloadLoading={verifiedBytes:0,totalBytes:0,currentPart:null,error:null,partPeakBytes:0};
  function fail(error){
    clearTimeout(bootstrapTimeout);
    const message=(error?.name==='TimeoutError'||error?.name==='AbortError')?
      'Loading timed out at '+(Module.payloadLoading.currentPart||'game startup')+'. Restart the local server and retry.':String(error?.message||error);Module.payloadLoading.error=message;
    status.textContent='Could not load the original game';detail.textContent=message;
    const retry=document.createElement('button');retry.textContent='Retry loading';retry.onclick=()=>location.reload();panel.append(retry);
    if(typeof addLog==='function')addLog('[payload] '+message);console.error('[payload]',error);
  }
  async function response(url){const result=await fetch(url,{cache:'no-store',...(typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function'?{signal:AbortSignal.timeout(60000)}:{})});if(!result.ok)throw Error(url+': HTTP '+result.status+'. Check that all numbered files are present.');return result;}
  function validate(file){
    if(!file || !Number.isSafeInteger(file.size) || file.size<1 || !Array.isArray(file.parts))throw Error('Invalid payload manifest.');
    let offset=0;file.parts.forEach((part,i)=>{
      if(part.index!==i+1 || part.offset!==offset || !Number.isSafeInteger(part.size) || part.size<1 || part.size>20000000 || !/^[a-z0-9.-]+$/i.test(part.filename) || !/^[a-f0-9]{64}$/.test(part.sha256))throw Error('Invalid part entry in '+file.name);
      offset+=part.size;
    });if(offset!==file.size)throw Error('Part sizes do not match '+file.name);
  }
  async function readPart(file,part){
      Module.payloadLoading.currentPart=part.filename;status.textContent='Loading '+file.label+' — part '+part.index+' of '+file.parts.length;
      let bytes=new Uint8Array(await (await response('parts/'+part.filename)).arrayBuffer());
      if(bytes.byteLength!==part.size)throw Error(part.filename+': wrong byte size ('+bytes.byteLength+'; expected '+part.size+'). Replace this part and retry.');
      Module.payloadLoading.partPeakBytes=Math.max(Module.payloadLoading.partPeakBytes,bytes.byteLength);
      let digest=await crypto.subtle.digest('SHA-256',bytes);
      const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      if(hash!==part.sha256)throw Error(part.filename+': SHA-256 mismatch. Replace this part with the supplied file and retry.');
      digest=null;
      verified+=part.size;bar.value=verified/total;detail.textContent=(verified/1000000).toFixed(1)+' / '+(total/1000000).toFixed(1)+' MB verified';
      Module.payloadLoading.verifiedBytes=verified;
      return bytes;
  }
  async function assemble(file){
    validate(file);let result=new Uint8Array(file.size);
    for(const part of file.parts){
      let bytes=await readPart(file,part);result.set(bytes,part.offset);
      // The verified part has been copied to its final asset buffer. Release
      // its backing storage immediately instead of waiting for a GC cycle.
      if(typeof bytes.buffer.transfer==='function')bytes.buffer.transfer(0);
      bytes=null;
    }
    return result.buffer;
  }
  async function instantiateVerifiedCode(file,imports){
    if(typeof WebAssembly.instantiateStreaming!=='function' || typeof ReadableStream!=='function'){
      let bytes=await assemble(file);const compiled=await WebAssembly.instantiate(bytes,imports);bytes=null;return compiled;
    }
    let index=0,streamError=null;
    const stream=new ReadableStream({
      type:'bytes',
      async pull(controller){
        try{
          if(index===file.parts.length){controller.close();return;}
          // A part enters the compiler only AFTER its checksum passes. Native
          // stream backpressure bounds queued data; no complete JS code copy.
          controller.enqueue(await readPart(file,file.parts[index++]));
        }catch(error){streamError=error;controller.error(error);}
      }
    });
    try{return await WebAssembly.instantiateStreaming(new Response(stream,{headers:{'Content-Type':'application/wasm'}}),imports);}
    catch(error){throw streamError||error;}
  }
  try{
    if(!crypto.subtle)throw Error('This loader needs localhost or an HTTPS address for checksum verification.');
    const manifest=await (await response('payload-manifest.json')).json();
    if(manifest.version!==1 || manifest.algorithm!=='SHA-256' || manifest.maxPartBytes!==20000000)throw Error('Unsupported payload manifest version.');
    const data=manifest.payloads.find(f=>f.name==='index.data'),wasm=manifest.payloads.find(f=>f.name==='index.wasm');
    const preload=manifest.preloadScript;
    if(manifest.assetCompression?.codec==='independent-raw-deflate'&&!preload)throw Error('This build needs asset-preload.js. Restore the matching payload-manifest.json and asset loader from the ZIP.');
    if(preload && (!/^[a-z0-9.-]+$/i.test(preload.filename) || !Number.isSafeInteger(preload.size) || preload.size<1 || preload.size>20000000 || !/^[a-f0-9]{64}$/.test(preload.sha256)))throw Error('Invalid asset preloader entry.');
    validate(data);validate(wasm);total=data.size+wasm.size+(preload?.size||0);Module.payloadLoading.totalBytes=total;
    // Let the discarded document's terminated workers release their shared
    // memory before allocating the next payload during a browser refresh.
    if(performance.getEntriesByType('navigation')[0]?.type==='reload'){
      status.textContent='Preparing original game…';
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
    let originalData=await assemble(data);
    status.textContent='Preparing original asset loader…';
    bootstrapTimeout=setTimeout(()=>fail(Error('The game runtime did not start after asset loading. Restart Launch.bat and use the matching index.js, asset-preload.js and manifest from this ZIP.')),30000);
    Module.getPreloadedPackage=function(name,size){
      if(size!==data.size || !name.endsWith('index.data') || !originalData)throw Error('Runtime and payload manifest differ. Reload the matching build files.');
      const buffer=originalData;originalData=null;return buffer;
    };
    Module.instantiateWasm=function(imports,receiveInstance){
      clearTimeout(bootstrapTimeout);
      (async()=>{
        const compiled=await instantiateVerifiedCode(wasm,imports);status.textContent='Starting original game…';
        receiveInstance(compiled.instance,compiled.module);
      })().catch(fail);return {};
    };
    const initialized=Module.onRuntimeInitialized;
    Module.onRuntimeInitialized=function(){panel.remove();Module.payloadLoading.currentPart=null;if(initialized)initialized();};
    if(preload){
      Module.payloadLoading.currentPart=preload.filename;status.textContent='Verifying original asset loader…';
      let bytes=new Uint8Array(await(await response(preload.filename)).arrayBuffer());
      if(bytes.length!==preload.size)throw Error(preload.filename+': wrong byte size. Replace this file and retry.');
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      if(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==preload.sha256)throw Error(preload.filename+': SHA-256 mismatch. Replace this file and retry.');
      verified+=bytes.length;Module.payloadLoading.verifiedBytes=verified;bar.value=verified/total;
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/javascript'}));
      if(typeof bytes.buffer.transfer==='function')bytes.buffer.transfer(0);bytes=null;
      try{await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=url;script.onload=resolve;script.onerror=()=>reject(Error(preload.filename+': could not execute the verified asset loader.'));document.body.append(script);});}
      finally{URL.revokeObjectURL(url);}
    }
    const script=document.createElement('script');script.src='index.js';script.onerror=()=>fail(Error('index.js could not be loaded.'));document.body.append(script);
  }catch(error){fail(error);}
})();
