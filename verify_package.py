"""Verify numbered payload files without assembling another complete copy."""
from pathlib import Path
import hashlib,json,sys

def verify(root):
 root=Path(root);manifest=json.loads((root/'payload-manifest.json').read_text());records=[]
 for payload in manifest['payloads']:
  combined=hashlib.sha256();offset=0
  for index,part in enumerate(payload['parts'],1):
   p=root/'parts'/part['filename'];hasher=hashlib.sha256();size=0
   assert part['index']==index and part['offset']==offset,'Incorrect order/offset'
   with p.open('rb') as f:
    for data in iter(lambda:f.read(1024*1024),b''):size+=len(data);hasher.update(data);combined.update(data)
   assert size==part['size'] and size<=20_000_000,'Incorrect part size: '+str(p)
   assert hasher.hexdigest()==part['sha256'],'Checksum mismatch: '+str(p)
   offset+=size
  assert offset==payload['size'] and combined.hexdigest()==payload['sha256'],'Combined payload checksum mismatch'
  records.append({'name':payload['name'],'bytes':offset,'parts':len(payload['parts']),'sha256':combined.hexdigest(),'passed':True})
 if manifest.get('preloadScript'):
  script=manifest['preloadScript'];p=root/script['filename'];assert p.resolve().parent==root.resolve(),'Invalid preloader path'
  data=p.read_bytes();assert len(data)==script['size'] and len(data)<=20_000_000,'Incorrect asset preloader size'
  assert hashlib.sha256(data).hexdigest()==script['sha256'],'Asset preloader checksum mismatch'
  records.append({'name':script['filename'],'bytes':len(data),'sha256':script['sha256'],'kind':'runtime-script','passed':True})
 (root/'package-verification.json').write_text(json.dumps(records,indent=2)+'\n');return records

if __name__=='__main__':print(json.dumps(verify(sys.argv[1] if len(sys.argv)>1 else Path(__file__).resolve().parent/'browser-build')))
