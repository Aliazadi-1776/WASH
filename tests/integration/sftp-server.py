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

async def main():
    key=asyncssh.generate_private_key('ssh-ed25519')
    factory=None if settings.get('no_sftp') else lambda channel: asyncssh.SFTPServer(channel,chroot=settings['root'])
    server=await asyncssh.create_server(Server,'127.0.0.1',0,server_host_keys=[key],sftp_factory=factory,kbdint_auth=False,encoding=None)
    print(json.dumps({'port':server.get_port(),'publicKey':key.export_public_key().decode().strip()}),flush=True)
    await asyncio.Future()

asyncio.run(main())
