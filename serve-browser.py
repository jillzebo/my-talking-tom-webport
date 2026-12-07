"""Standalone local server: preserve save origin, detect conflicts, survive closed logs."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse,hashlib,json,urllib.request,os,socket

root=Path(__file__).resolve().parent
identity_files=['serve-browser.py','index.html','index.js','payload-loader.js','payload-manifest.json']
def build_id():
 h=hashlib.sha256()
 for name in identity_files:h.update((root/name).read_bytes())
 return h.hexdigest()

class Handler(SimpleHTTPRequestHandler):
 def log_message(self,format,*args):
  try:super().log_message(format,*args)
  except (OSError,ValueError):pass  # A closed console must not break HTTP responses.
 def end_headers(self):
  self.send_header('Cross-Origin-Opener-Policy','same-origin')
  self.send_header('Cross-Origin-Embedder-Policy','require-corp')
  self.send_header('Cache-Control','no-store')
  super().end_headers()
 def do_GET(self):
  if self.path.split('?')[0]=='/__port_build__':
   try:current=build_id()
   except OSError:self.send_error(503,'Build files moved or missing; restart the server');return
   if current!=self.server.build_id:self.send_error(409,'Build files changed; restart the server');return
   data=json.dumps({'application':'talking-tom-browser-export','buildId':self.server.build_id}).encode()
   self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
  else:super().do_GET()
 def do_POST(self):
  if self.path=='/__diagnostics':
   self.rfile.read(min(int(self.headers.get('Content-Length','0')),1_000_000));self.send_response(204);self.end_headers()
  else:self.send_error(404)

class Server(ThreadingHTTPServer):
 request_queue_size=256
 daemon_threads=True
 allow_reuse_address=os.name!='nt'
 def server_bind(self):
  if os.name=='nt':self.socket.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
  super().server_bind()

def main():
 parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,default=8080);args=parser.parse_args()
 expected=build_id();url=f'http://localhost:{args.port}/'
 try:server=Server(('127.0.0.1',args.port),partial(Handler,directory=str(root)))
 except OSError as error:
  try:
   with urllib.request.urlopen(url+'__port_build__',timeout=3) as response:existing=json.load(response)
   if existing.get('application')=='talking-tom-browser-export' and existing.get('buildId')==expected:
    print(f'This exact build is already running. Open {url}',flush=True);return 0
  except Exception:pass
  print(f'Cannot start: port {args.port} is occupied by another or unresponsive server.\n'
        'Close the older server window and run Launch.bat again, then refresh the game.\n'
        f'Keep port {args.port} to retain your existing browser save.\n'
        'Alternatively use Launch.bat --port 8090 (a different port uses a separate browser save).\n'
        f'Details: {error}',flush=True);return 1
 server.build_id=expected
 print(f'Open {url} - Ctrl+C to stop.\nLeave this server window open while playing.',flush=True)
 with server:
  try:server.serve_forever()
  except KeyboardInterrupt:pass
 return 0

if __name__=='__main__':raise SystemExit(main())
