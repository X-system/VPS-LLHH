"""Render only the trusted installer into the fixed controller namespace.
The application source stays shared and selects its installed component layout.
No server-supplied paths, shell snippets, or mutable runtime rewriting are used.
"""
import pathlib,sys
source=pathlib.Path(sys.argv[1]).resolve();target=pathlib.Path(sys.argv[2]);text=(source/'install.sh').read_text(encoding='utf-8')
assert '# LLHH_COMPONENT_DISPATCH' in text
text=text.replace('# LLHH_COMPONENT_DISPATCH','# LLHH_COMPONENT_READY').replace('LLHH_INSTALL_NAMESPACE=node','LLHH_INSTALL_NAMESPACE=controller')
text=text.replace('OTHER_BASE=/usr/local/lib/vps-panel','OTHER_BASE=LLHH_OTHER_NODE_BASE')
text=text.replace(".get('name')=='vps-panel'",".get('name')=='LLHH_PACKAGE_NAME'")
text=text.replace('vps-panel','llhh-controller').replace('vps_panel','llhh_controller').replace('LLHH_PACKAGE_NAME','vps-panel')
# Shared menu asset and host acceleration resources are intentionally shared.
text=text.replace('/app/config/llhh-controller','/app/config/vps-panel')
text=text.replace('LLHH_OTHER_NODE_BASE','/usr/local/lib/vps-panel')
target.write_bytes(text.encode('utf-8'))

assert 'LLHH_OTHER_NODE_BASE' not in text and '/etc/vps-panel' not in text and '/var/lib/vps-panel' not in text
