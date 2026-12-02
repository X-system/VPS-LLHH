import sys
sys.dont_write_bytecode = True
import errno
import importlib.util
import pathlib
import socket
import unittest
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location('install_network', pathlib.Path(__file__).resolve().parents[1] / 'scripts/install_network.py')
network = importlib.util.module_from_spec(spec)
spec.loader.exec_module(network)

class InstallerNetworkTests(unittest.TestCase):
    def test_active_listener_is_rejected_without_stopping_it(self):
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            listener.listen()
            port = listener.getsockname()[1]
            with patch.object(network, 'listener_description', return_value='其他服务或进程 PID 42'):
                with self.assertRaisesRegex(ValueError, '已被占用.*PID 42.*未停止'):
                    network.check_listener('127.0.0.1', port)
            with socket.create_connection(('127.0.0.1', port), timeout=1):
                pass

    def test_posix_preflight_uses_reuse_before_binding(self):
        server = MagicMock()
        with patch.object(network.socket, 'socket') as factory, patch.object(network.os, 'name', 'posix'):
            factory.return_value.__enter__.return_value = server
            network.check_listener('0.0.0.0', 18443)
        self.assertEqual(server.mock_calls[:2], [unittest.mock.call.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1), unittest.mock.call.bind(('0.0.0.0', 18443))])

    @unittest.skipUnless(network.os.name == 'posix', 'Linux TCP TIME_WAIT semantics')
    def test_stopped_listener_time_wait_does_not_block_reinstall(self):
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(('127.0.0.1', 0))
            listener.listen()
            port = listener.getsockname()[1]
            client = socket.create_connection(('127.0.0.1', port))
            accepted, _ = listener.accept()
            accepted.close()  # server sends the first FIN and enters TIME_WAIT
            client.recv(1)
            client.close()
        with socket.socket() as plain:
            with self.assertRaises(OSError) as failure:
                plain.bind(('127.0.0.1', port))
            self.assertEqual(failure.exception.errno, errno.EADDRINUSE)
        network.check_listener('127.0.0.1', port)

    def test_listener_owner_is_component_specific(self):
        output = MagicMock(stdout='users:(("node",pid=42,fd=7))')
        for component, expected in [('controller', '当前面板服务尚未退出'), ('node', '其他服务或进程')]:
            with patch.object(network.subprocess, 'run', return_value=output), patch.object(network.pathlib.Path, 'read_text', return_value='0::/system.slice/llhh-controller-web.service\n'):
                description = network.listener_description(18445, component)
                self.assertIn(expected, description)
                self.assertIn('PID 42', description)

    def test_unrelated_bind_error_is_preserved(self):
        with patch.object(network.socket, 'socket') as factory:
            factory.return_value.__enter__.return_value.bind.side_effect = OSError(errno.EACCES, 'denied')
            with self.assertRaises(OSError) as failure:
                network.check_listener('127.0.0.1', 1)
            self.assertEqual(failure.exception.errno, errno.EACCES)

if __name__ == '__main__':
    unittest.main()
