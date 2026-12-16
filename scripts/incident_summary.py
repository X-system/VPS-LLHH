"""Local-only incident summary. Input is downloaded JSONL or JSONL.gz, never SSH."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path

MAX_RECORD = 512 * 1024
KINDS = frozenset("""
connected disconnected TCP_request TCP_closed TCP_error UDP_request UDP_closed
UDP_error connection_authenticated connection_closed connection_failure
connection_socket_error ip_decision node_ip_decision ip_threshold_alert
collector_error journal_gap snapshot_gap hy2_stream_gap service_event egress_probe
egress_probe_gap kernel_event connection_progress hy2_stream_progress
""".split())


def summarize(files, begin, end, user=None):
    if not 0 < end - begin <= 3600000:
        raise ValueError('单次分析范围须在一小时内')
    buckets = {}
    invalid = oversized = 0
    for filename in files:
        path = Path(filename)
        opener = gzip.open if path.suffix == '.gz' else open
        with opener(path, 'rb') as source:
            while True:
                line = source.readline(MAX_RECORD + 1)
                if not line:
                    break
                if len(line) > MAX_RECORD:
                    oversized += 1
                    while line and not line.endswith(b'\n'):
                        line = source.readline(MAX_RECORD + 1)
                    continue
                try:
                    row = json.loads(line)
                    if not isinstance(row, dict) or type(row.get('at')) is not int:
                        raise ValueError()
                except (ValueError, RecursionError):
                    invalid += 1
                    continue
                at = row['at']
                if not begin <= at < end:
                    continue
                event = row['event'] if isinstance(row.get('event'), dict) else row
                if user and event.get('userId') not in (None, user):
                    continue
                name = event.get('event') or event.get('kind')
                kind = name.replace(' ', '_') if isinstance(name, str) else ''
                bucket = buckets.setdefault(at // 1000, Counter())
                bucket[kind if kind in KINDS else 'other'] += 1
                if event.get('allowed') is False and not event.get('release'):
                    bucket['denied'] += 1
                if 'H3_FRAME_UNEXPECTED' in str(event.get('error', '')):
                    bucket['h3_frame_error'] += 1
    return dict(invalid=invalid, oversized=oversized, seconds=buckets)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('begin', type=int, help='开始时间戳，毫秒')
    parser.add_argument('end', type=int, help='结束时间戳，毫秒，不含')
    parser.add_argument('files', nargs='+')
    parser.add_argument('--user')
    options = parser.parse_args()
    print(json.dumps(summarize(**vars(options)), sort_keys=True))
