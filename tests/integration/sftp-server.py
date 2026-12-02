"""Private loopback SFTP peer. No production host or personal key is used."""
import asyncio
import hmac
import json
import sys
import asyncssh

settings = json.loads(sys.stdin.buffer.readline().decode('utf-8'))

class Server(asyncssh.SSHServer):
    def begin_auth(self, username):
        return True
    def password_auth_supported(self):
        return True
    def public_key_auth_supported(self):
        return 'public_key' in settings
    def validate_password(self, username, password):
        print(json.dumps({'authAttempt': True}), flush=True)
        return username == 'wash-test' and hmac.compare_digest(password.encode(), settings['password'].encode())
    def validate_public_key(self, username, key):
        return username == 'wash-test' and key.export_public_key().decode().strip() == settings.get('public_key')

dropped=False
class TestSFTP(asyncssh.SFTPServer):
    def __init__(self, channel):
        super().__init__(channel,chroot=settings['root'])
    def open(self,path,pflags,attrs):
        if settings.get('deny') and path.startswith(b'/denied/'):
            raise asyncssh.SFTPPermissionDenied('Test account cannot write here')
        return super().open(path,pflags,attrs)
    async def read(self,file_obj,offset,size):
        global dropped
        if settings.get('drop_read') and 'drop.bin' in str(getattr(file_obj,'name','')) and not dropped:
            dropped=True
            self.channel.get_connection().abort()
            raise asyncssh.SFTPConnectionLost('Test connection interrupted')
        if settings.get('short_reads'):
            size=min(size,4096)
        return super().read(file_obj,offset,size)
    async def write(self,file_obj,offset,data):
        if settings.get('delay'):
            await asyncio.sleep(settings['delay'])
        return super().write(file_obj,offset,data)
    async def scandir(self,path):
        async for item in super().scandir(path):
            yield item
        if path in (b'/',b'.') and settings.get('virtual_name'):
            yield asyncssh.SFTPName(settings['virtual_name'].encode(),attrs=asyncssh.SFTPAttrs(permissions=0o100644,size=7,mtime=1))

async def main():
    key=asyncssh.generate_private_key('ssh-ed25519')
    factory=None if settings.get('no_sftp') else TestSFTP
    server=await asyncssh.create_server(Server,'127.0.0.1',0,server_host_keys=[key],sftp_factory=factory,kbdint_auth=False,encoding=None)
    print(json.dumps({'port':server.get_port(),'publicKey':key.export_public_key().decode().strip()}),flush=True)
    await asyncio.Future()

asyncio.run(main())
