"""Disposable full integration: no production configuration, secrets or ports.

Run from the feature worktree: python -B tests/document-library-runtime/run.py
Only pre-existing images are used; all named resources carry a random project.
The source mount is read-only. Compose JSON and synthetic state live outside Git.
"""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import uuid


ROOT = Path(__file__).resolve().parents[2]
PROJECT = 'dl-validation-' + uuid.uuid4().hex[:10]
N8N = 'docker.n8n.io/n8nio/n8n:2.25.7'
PACKAGE = '/usr/local/lib/node_modules/n8n/node_modules/.pnpm/@n8n+n8n-nodes-langchain@file+packages+@n8n+nodes-langchain_8bf81e0cdf1fe65cc684d3daaa3ca5c1/node_modules/@n8n/n8n-nodes-langchain/dist'


def command(args, timeout=120, check=True):
    result = subprocess.run(args, cwd=ROOT, text=True, encoding='utf-8', errors='replace', capture_output=True, timeout=timeout)
    if result.stdout:
        print(result.stdout, end='', flush=True)
    if result.stderr:
        print(result.stderr, end='', flush=True)
    if check and result.returncode:
        raise RuntimeError(f'command failed ({result.returncode}): {args[:5]}')
    return result


def service(image, memory='512m', user=None):
    value = {'image': image, 'networks': ['isolated'], 'read_only': True,
             'cap_drop': ['ALL'], 'security_opt': ['no-new-privileges:true'],
             'mem_limit': memory, 'memswap_limit': memory, 'cpus': 1, 'pids_limit': 128,
             'tmpfs': ['/tmp:rw,nosuid,nodev,size=134217728,mode=1777'],
             'logging': {'driver': 'local', 'options': {'max-size': '5m', 'max-file': '2'}}}
    if user:
        value['user'] = user
    return value


def main():
    # Do not inherit host app configuration. Docker itself retains its normal context.
    with tempfile.TemporaryDirectory(prefix=PROJECT + '-') as directory:
        compose = Path(directory) / 'compose.json'
        masked_env = Path(directory) / 'synthetic.env'
        masked_env.write_text('# Disposable synthetic validation only\n', encoding='utf-8')
        source = str(ROOT).replace('\\', '/')
        mount = source + ':/source:ro'
        common = {'N8N_DIAGNOSTICS_ENABLED': 'false', 'N8N_VERSION_NOTIFICATIONS_ENABLED': 'false',
                  'N8N_TEMPLATES_ENABLED': 'false', 'N8N_RUNNERS_ENABLED': 'true', 'N8N_RUNNERS_MODE': 'external',
                  'N8N_RUNNERS_AUTH_TOKEN': 'synthetic-runner-auth-key-123456789', 'N8N_RUNNERS_BROKER_LISTEN_ADDRESS': '0.0.0.0',
                  'N8N_BLOCK_ENV_ACCESS_IN_NODE': 'false', 'N8N_ENCRYPTION_KEY': 'synthetic-encryption-key-123456789',
                  'N8N_ORCHESTRATOR_POLICY_FILE': '/policy/orchestrator-config.json',
                  'CRAWLER_ADMIN_BASE_URL': 'http://synthetic:8080', 'CRAWLER_INTERNAL_TOKEN': 'synthetic-utility-key',
                  'API_PROXY_TOKEN': 'synthetic-utility-key', 'N8N_LOG_LEVEL': 'info',
                  'N8N_SSRF_ALLOWED_HOSTNAMES': 'synthetic', 'N8N_SSRF_ALLOWED_IP_RANGES': '172.16.0.0/12',
                  'GENERIC_TIMEZONE': 'Europe/Amsterdam', 'NODE_FUNCTION_ALLOW_BUILTIN': 'url,http,https,fs,path,crypto'}
        library = {'DOCUMENT_LIBRARY_ADMIN_TOKEN': 'a' * 40, 'DOCUMENT_LIBRARY_TOOL_TOKEN': 't' * 40,
                   'DOCUMENT_LIBRARY_FULL_READ_MAX_CHARS': '8000'}
        services = {}
        tika = services['tika'] = service('apache/tika:4.3.0-full', '768m', '10001:10001')
        tika['environment'] = {'JAVA_TOOL_OPTIONS': '-Xms64m -Xmx384m -XX:ActiveProcessorCount=1 -Djdk.xml.entityExpansionLimit=64000 -Djdk.xml.elementAttributeLimit=10000 -Djdk.xml.maxGeneralEntitySizeLimit=0 -Djdk.xml.totalEntitySizeLimit=50000000 -Djdk.xml.maxElementDepth=0 -Djdk.xml.entityReplacementLimit=3000000 -Djdk.xml.maxParameterEntitySizeLimit=1000000'}
        qdrant = services['qdrant'] = service('qdrant/qdrant:v1.16.2', '384m')
        qdrant['volumes'] = ['qdrant:/qdrant/storage']
        qdrant['environment'] = {'QDRANT__STORAGE__SNAPSHOTS_PATH': '/tmp/snapshots',
                                'QDRANT__TELEMETRY_DISABLED': 'true', 'QDRANT__SERVICE__MAX_WORKERS': '1'}
        backend = services['backend'] = service('python:3.14.11-slim', '512m', '10001:10001')
        backend.update({'volumes': [mount, 'data:/data', 'watch:/watch:ro'], 'working_dir': '/source/services/document-library',
                        'command': ['python', '-B', '-m', 'document_library'], 'environment': {**library,
                          'DOCUMENT_LIBRARY_DATA_DIR': '/data', 'DOCUMENT_LIBRARY_WATCH_DIR': '/watch',
                          'DOCUMENT_LIBRARY_TIKA_URL': 'http://tika:9998/tika',
                          'DOCUMENT_LIBRARY_QDRANT_URL': 'http://qdrant:6333',
                          'DOCUMENT_LIBRARY_COLLECTION': 'govchat_central_documents_runtime',
                          'DOCUMENT_LIBRARY_LITELLM_URL': 'http://synthetic:8081/v1/embeddings',
                          'DOCUMENT_LIBRARY_LITELLM_TOKEN': 'synthetic-backend-provider-key',
                          'DOCUMENT_LIBRARY_MODEL': 'synthetic-embedding', 'DOCUMENT_LIBRARY_DIMENSIONS': '4',
                          'DOCUMENT_LIBRARY_SUMMARY_URL': 'http://synthetic:8081/v1/chat/completions',
                          'DOCUMENT_LIBRARY_SUMMARY_MODEL': 'synthetic-summary', 'DOCUMENT_LIBRARY_HTTP_TIMEOUT': '30',
                          'DOCUMENT_LIBRARY_PROCESSING_TIMEOUT': '120', 'DOCUMENT_LIBRARY_MAX_ATTEMPTS': '1',
                          'DOCUMENT_LIBRARY_MAX_BYTES': '52428800',
                          'DOCUMENT_LIBRARY_STABLE_SECONDS': '1', 'DOCUMENT_LIBRARY_SCAN_SECONDS': '1'}})
        synthetic = services['synthetic'] = service('govchat-manual-admin:3a52dc5-local', '384m', '10001:10001')
        synthetic.update({'entrypoint': ['node'], 'command': ['/source/tests/document-library-runtime/servers.cjs'],
                          'volumes': [mount, 'watch:/watch', 'policy:/policy'],
                          'environment': {**library, 'DOCUMENT_LIBRARY_URL': 'http://backend:8090', 'DOCUMENT_LIBRARY_MAX_BYTES': '52428800', 'NODE_PATH': '/app/node_modules'}})
        n8n = services['n8n'] = service(N8N, '1024m', '1000:1000')
        n8n['tmpfs'].append('/home/node/.cache:rw,nosuid,nodev,size=67108864,uid=1000,gid=1000,mode=700')
        n8n.update({'environment': common, 'volumes': [mount, 'n8n:/home/node/.n8n', 'policy:/policy',
          source + '/scripts/n8n-orchestrator-tool-policy.js:/opt/govchat/n8n-orchestrator-tool-policy.js:ro',
          source + '/scripts/n8n-createAgentSequence.patched.js:' + PACKAGE + '/nodes/agents/Agent/agents/ToolsAgent/V3/helpers/createAgentSequence.js:ro',
          source + '/scripts/n8n-toolCalculator.patched.js:' + PACKAGE + '/nodes/tools/ToolCalculator/ToolCalculator.node.js:ro'],
          'entrypoint': ['/bin/sh', '-c'], 'command': ['node /source/tests/document-library-runtime/prepare.cjs && n8n import:credentials --input=/tmp/credentials.json && n8n import:workflow --input=/tmp/workflows.json && n8n publish:workflow --id=govchat-document-library && n8n publish:workflow --id=govchat-document-library-ingestion && n8n publish:workflow --id=dl-runtime-agent && exec n8n start']})
        runners = services['runners'] = service('n8nio/runners:2.25.7', '512m', '1000:1000')
        runners.update({'environment': {**common, 'N8N_RUNNERS_TASK_BROKER_URI': 'http://n8n:5679', 'N8N_RUNNERS_AUTO_SHUTDOWN_TIMEOUT': '120'},
                        'volumes': [source + '/n8n/task-runners.json:/etc/n8n-task-runners.json:ro', 'policy:/policy:ro']})
        config = {'services': services, 'networks': {'isolated': {'internal': True}},
                  'volumes': {name: {} for name in ['data', 'watch', 'policy', 'n8n', 'qdrant']}}
        if (ROOT / '.env').exists():
            for value in services.values():
                if mount in value.get('volumes', []):
                    value['volumes'].append(str(masked_env).replace('\\', '/') + ':/source/.env:ro')
        compose.write_text(json.dumps(config), encoding='utf-8')
        cli = ['docker', 'compose', '--project-name', PROJECT, '--file', str(compose)]
        original = command(['docker', 'ps', '-q']).stdout.split()
        print('DISPOSABLE_PROJECT ' + PROJECT, flush=True)
        try:
            # Fresh volumes only; ownership initialization never touches existing state.
            command(cli + ['run', '--rm', '--no-deps', '--user', '0:0', '--cap-add', 'CHOWN', '--cap-add', 'FOWNER', '--entrypoint', 'python', 'backend', '-c',
                           "import os; os.chown('/data',10001,10001); os.chmod('/data',0o700)"])
            command(cli + ['run', '--rm', '--no-deps', '--user', '0:0', '--cap-add', 'CHOWN', '--cap-add', 'FOWNER', '--entrypoint', '/bin/sh', 'n8n', '-c',
                           'chown 1000:1000 /home/node/.n8n; chmod 777 /policy; chmod 777 /tmp'])
            command(cli + ['run', '--rm', '--no-deps', '--user', '0:0', '--entrypoint', '/bin/sh', 'synthetic', '-c', 'chmod 777 /watch'])
            command(cli + ['up', '-d', '--pull', 'never', 'tika', 'qdrant', 'synthetic', 'backend'])
            command(cli + ['exec', '-T', 'synthetic', 'node', '/source/tests/document-library-runtime/validate.cjs', 'seed'], timeout=150)
            command(cli + ['up', '-d', '--pull', 'never', 'n8n', 'runners'])
            command(cli + ['exec', '-T', 'synthetic', 'node', '/source/tests/document-library-runtime/validate.cjs'], timeout=600)
            # Inspect durable cleanup and safe actual scheduled-execution output.
            command(cli + ['exec', '-T', 'backend', 'python', '-B', '-c',
                "import sqlite3,pathlib; d=sqlite3.connect('/data/library.sqlite3'); r=d.execute('select state,summary,summary_model,summary_truncated from versions').fetchall(); assert all(x[0]=='cleaned' and x[1:]==(None,None,None) for x in r),r; assert d.execute('select count(*) from passages').fetchone()[0]==0; assert not list(pathlib.Path('/data/blobs').iterdir()); assert d.execute('select count(*) from tombstones').fetchone()[0]==2; print('PASS durable original/passage/obsolete-summary cleanup and both hash tombstones')"])
            command(cli + ['exec', '-T', 'n8n', 'node', '/source/tests/document-library-runtime/executions.cjs'])
            command(cli + ['logs', '--tail', '35', 'runners'])
            command(cli + ['exec', '-T', 'backend', 'python', '-B', '-c',
                "from pathlib import Path; expected=512*1024*1024; rows=Path('/proc/self/cgroup').read_text().splitlines(); group=next((s.split(':')[2] for s in rows if 'memory' in s.split(':')[1].split(',')),None); pairs=[('/sys/fs/cgroup/memory.peak','/sys/fs/cgroup/memory.max'),('/sys/fs/cgroup/memory/memory.max_usage_in_bytes','/sys/fs/cgroup/memory/memory.limit_in_bytes')]+([('/sys/fs/cgroup/memory'+group+'/memory.max_usage_in_bytes','/sys/fs/cgroup/memory'+group+'/memory.limit_in_bytes')] if group else []); pair=next((p for p in pairs if all(Path(x).exists() for x in p) and Path(p[1]).read_text().strip()==str(expected)),None); assert pair,'No matching current-container memory cgroup'; peak=int(Path(pair[0]).read_text()); assert 0<peak<=expected; print('CGROUP_MEMORY_PEAK backend bytes='+str(peak)+' limit='+str(expected))"])
            command(cli + ['exec', '-T', 'synthetic', 'node', '/source/tests/document-library-runtime/memory.cjs', str(384 * 1024 * 1024)])
            ids = command(cli + ['ps', '-q']).stdout.split()
            for container in ids:
                details = json.loads(subprocess.check_output(['docker', 'inspect', container], text=True))[0]
                host = details['HostConfig']
                assert not host['PortBindings'] and host['ReadonlyRootfs'] and host['Memory'] > 0
                assert host['NanoCpus'] > 0 and host['PidsLimit'] > 0 and not details['State']['OOMKilled']
                assert list(details['NetworkSettings']['Networks']) == [PROJECT + '_isolated']
                assert not any(value.startswith('DOCUMENT_LIBRARY_') for value in details['Config']['Env']) if 'n8n-' in details['Name'] or 'runners-' in details['Name'] else True
                command(['docker', 'inspect', '--format', '{{.Name}} memory={{.HostConfig.Memory}} cpu={{.HostConfig.NanoCpus}} ports={{json .HostConfig.PortBindings}} oom={{.State.OOMKilled}} networks={{json .NetworkSettings.Networks}}', container])
            network = json.loads(subprocess.check_output(['docker', 'network', 'inspect', PROJECT + '_isolated'], text=True))[0]
            assert network['Internal'] is True
            print('PASS full disposable external-runner integration', flush=True)
        except Exception:
            command(cli + ['logs', '--tail', '100'], check=False)
            raise
        finally:
            command(cli + ['down', '--volumes', '--remove-orphans', '--timeout', '10'], check=False)
            leftovers = command(['docker', 'ps', '-a', '-q', '--filter', 'label=com.docker.compose.project=' + PROJECT]).stdout.strip()
            volumes = command(['docker', 'volume', 'ls', '-q', '--filter', 'label=com.docker.compose.project=' + PROJECT]).stdout.strip()
            networks = command(['docker', 'network', 'ls', '-q', '--filter', 'label=com.docker.compose.project=' + PROJECT]).stdout.strip()
            assert not (leftovers or volumes or networks), 'disposable cleanup incomplete'
            remaining = command(['docker', 'ps', '-q']).stdout.split()
            assert set(original).issubset(remaining), 'pre-existing container no longer running'
            print('PASS cleanup: no task containers/volumes/networks; pre-existing container IDs remain running', flush=True)


if __name__ == '__main__':
    main()
