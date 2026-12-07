export const proxyTypes=['socks5','socks5-tls','http','https','mtproto','mtproto-faketls'];
export const usesTLS=type=>type==='https'||type==='socks5-tls';
export const usesMTProto=type=>type==='mtproto'||type==='mtproto-faketls';
