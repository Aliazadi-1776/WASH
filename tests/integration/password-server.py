"""Loopback-only password-auth test peer. Secrets and host keys live in RAM."""
import asyncio
import hmac
import json
import sys
import asyncssh

# Pipes use the platform locale on Windows; the Node fixture always sends UTF-8.
credentials = json.loads(sys.stdin.buffer.readline().decode("utf-8"))


class Server(asyncssh.SSHServer):
    def begin_auth(self, username):
        return True

    def password_auth_supported(self):
        return True

    def validate_password(self, username, password):
        if credentials.get("reportAttempts"):
            print(json.dumps({"authAttempt": True}), flush=True)
        return username == "wash-test" and hmac.compare_digest(
            password.encode(), credentials["password"].encode()
        )


async def echo_peer(process):
    process.stdout.write(b"PASSWORD_AUTH_OK> ")
    line = b""
    while True:
        try:
            data = await process.stdin.read(1)
        except asyncssh.TerminalSizeChanged:
            continue
        if not data:
            break
        line += data
        if b"ping" in line:
            process.stdout.write(b"\r\n__PASSWORD_CHANNEL_PONG__\r\n")
            line = b""


async def main():
    key = asyncssh.generate_private_key("ssh-ed25519")
    server = await asyncssh.create_server(
        Server, "127.0.0.1", 0, server_host_keys=[key],
        process_factory=echo_peer, encoding=None, line_editor=False,
        password_auth=True, kbdint_auth=False, public_key_auth=False,
    )
    print(json.dumps({"port": server.get_port(), "publicKey": key.export_public_key().decode().strip()}), flush=True)
    await asyncio.Future()


asyncio.run(main())
