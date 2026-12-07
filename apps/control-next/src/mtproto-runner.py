"""Run the pinned engine with all outbound streams forced through this user's line."""
import asyncio
import importlib.util
import json
import sys

def main():
    with open(sys.argv[1], encoding='utf-8') as source:
        spec = json.load(source)
    module_spec = importlib.util.spec_from_file_location('llhh_mt_engine', spec['engine'])
    engine = importlib.util.module_from_spec(module_spec)
    module_spec.loader.exec_module(engine)
    configuration = {'PORT': spec['port'], 'USERS': {'user': spec['secret']},
        'MODES': {'classic': False, 'secure': not spec['fakeTLS'], 'tls': spec['fakeTLS']},
        'TLS_DOMAIN': spec['domain'], 'LISTEN_ADDR_IPV4': '127.0.0.1',
        'LISTEN_ADDR_IPV6': '', 'USE_MIDDLE_PROXY': False, 'PREFER_IPV6': False,
        'MASK': False, 'STATS_PRINT_PERIOD': 0, 'METRICS_PORT': None,
        'REPLAY_CHECK_LEN': 65536, 'CLIENT_IPS_LEN': 0}
    engine.runpy.run_path = lambda _: configuration
    sys.argv = ['llhh-mt-engine', 'fixed-config']
    engine.init_config()
    engine.ensure_users_in_user_stats()
    engine.init_proxy_start_time()
    engine.my_ip_info = {'ipv4': '127.0.0.1', 'ipv6': None}
    original_open = asyncio.open_connection

    async def through_line(host, port, **kwargs):
        reader, writer = await original_open('127.0.0.1', spec['upstreamPort'],
            limit=kwargs.get('limit', 65536))
        try:
            user = spec['username'].encode()
            password = spec['password'].encode()
            writer.write(b'\x05\x01\x02')
            await writer.drain()
            if await reader.readexactly(2) != b'\x05\x02':
                raise ConnectionError('upstream rejected authentication')
            writer.write(b'\x01' + bytes([len(user)]) + user + bytes([len(password)]) + password)
            await writer.drain()
            if await reader.readexactly(2) != b'\x01\x00':
                raise ConnectionError('upstream authentication failed')
            address = str(host).encode('idna')
            writer.write(b'\x05\x01\x00\x03' + bytes([len(address)]) + address + int(port).to_bytes(2, 'big'))
            await writer.drain()
            reply = await reader.readexactly(4)
            if reply[:2] != b'\x05\x00':
                raise ConnectionError('upstream destination unavailable')
            size = 4 if reply[3] == 1 else 16 if reply[3] == 4 else (await reader.readexactly(1))[0] if reply[3] == 3 else -1
            if size < 0:
                raise ConnectionError('upstream response invalid')
            await reader.readexactly(size + 2)
            return reader, writer
        except BaseException:
            writer.close()
            raise

    async def bounded_open(host, port, **kwargs):
        return await asyncio.wait_for(through_line(host, port, **kwargs), 12)

    asyncio.open_connection = bounded_open

    async def serve():
        server = await asyncio.start_server(engine.handle_client_wrapper, '127.0.0.1', spec['port'], limit=engine.get_to_tg_bufsize())
        async with server:
            await server.serve_forever()
    asyncio.run(serve())

if __name__ == '__main__':
    main()
