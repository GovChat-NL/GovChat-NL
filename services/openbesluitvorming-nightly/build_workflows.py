"""Inactive, secret-free schedule templates; deployment never runs this automatically."""
import json
import uuid

AUTH = {'httpHeaderAuth': {'id': 'govchat-nightly-sync-auth', 'name': 'GovChat Nightly Sync Internal Auth'}}
SETTINGS = {'executionOrder': 'v1', 'timezone': 'Europe/Amsterdam',
            'availableInMCP': False, 'saveDataErrorExecution': 'none',
            'saveDataSuccessExecution': 'none', 'saveManualExecutions': False}


def node(name, kind, params, x, version=1, **extra):
    return {'id': str(uuid.uuid4()), 'name': name, 'type': 'n8n-nodes-base.' + kind,
            'typeVersion': version, 'position': [x, 0], 'parameters': params, **extra}


def http(name, endpoint, body, x):
    return node(name, 'httpRequest', {'method': 'POST', 'url': 'http://nightly-sync:8091' + endpoint,
                'authentication': 'genericCredentialType', 'genericAuthType': 'httpHeaderAuth',
                'sendBody': True, 'specifyBody': 'json', 'jsonBody': body,
                'options': {'timeout': 15000}}, x, 4.2, credentials=AUTH)


def connect(workflow, src, target, output=0):
    ports = workflow['connections'].setdefault(src, {'main': []})['main']
    while len(ports) <= output:
        ports.append([])
    ports[output].append({'node': target, 'type': 'main', 'index': 0})


def workflow(source):
    w = {'id': 'govchat-nightly-' + source, 'name': 'GovChat - Nightly ' + source + ' (02:00 NL)',
         'active': False, 'settings': SETTINGS.copy(), 'nodes': [], 'connections': {},
         'description': 'Daily 02:00 Europe/Amsterdam. 03:00 only on spring-forward date. Durable dispatcher prevents repeated/overlapping starts.'}
    w['nodes'] = [node('Nightly 02:00 and DST fallback', 'scheduleTrigger',
                     {'rule': {'interval': [{'field': 'cronExpression', 'expression': '0 0 2,3 * * *'}]}}, 0, 1.2),
                  node('Manual schedule-safe check', 'manualTrigger', {}, 0)]
    endpoint = '/claim/topdesk' if source == 'topdesk' else '/start/openbesluitvorming'
    w['nodes'].append(http('Claim nightly run', endpoint, '={{ JSON.stringify({owner: String($execution.id)}) }}', 250))
    connect(w, w['nodes'][0]['name'], 'Claim nightly run')
    connect(w, w['nodes'][1]['name'], 'Claim nightly run')
    if source == 'topdesk':
        w['settings']['executionTimeout'] = 72000
        w['nodes'] += [node('Only new claim', 'code', {'jsCode': 'return $input.all().filter(item => item.json.claimed === true);'}, 500, 2),
                       http('Start TOPdesk session', '/start/topdesk',
                            '={{ JSON.stringify({day: $("Claim nightly run").first().json.day, owner: $("Claim nightly run").first().json.owner}) }}', 625),
                       node('Require TOPdesk session acknowledgement', 'code',
                            {'jsCode': "if($json.started!==true)throw new Error('TOPdesk session start was not durably acknowledged');return $input.all();"}, 700, 2),
                       node('Run existing TOPdesk ingest', 'executeWorkflow',
                             {'workflowId': {'__rl': True, 'mode': 'list', 'value': '3d74c6d5-0475-4b79-9f11-2a876fd1c001',
                                             'cachedResultName': 'TOPdesk - Ingest Knowledge Items'},
                              'workflowInputs': {'mappingMode': 'defineBelow', 'value': {
                                  'nightly_day': '={{ $("Claim nightly run").first().json.day }}',
                                  'nightly_owner': '={{ $("Claim nightly run").first().json.owner }}'},
                                  'attemptToConvertTypes': False, 'convertFieldsToString': False},
                              'options': {'waitForSubWorkflow': True}}, 750, 1.3,
                             alwaysOutputData=True, onError='continueErrorOutput')]
        connect(w, 'Claim nightly run', 'Only new claim')
        connect(w, 'Only new claim', 'Start TOPdesk session')
        connect(w, 'Start TOPdesk session', 'Require TOPdesk session acknowledgement')
        connect(w, 'Require TOPdesk session acknowledgement', 'Run existing TOPdesk ingest')
        # Start retries are safe only under the owner-bound idempotent contract.
        start = next(n for n in w['nodes'] if n['name'] == 'Start TOPdesk session')
        start.update(retryOnFail=True, maxTries=3, waitBetweenTries=1000,
                     onError='continueErrorOutput')
        connect(w, 'Start TOPdesk session', 'Compact TOPdesk error', 1)
        ack = next(n for n in w['nodes'] if n['name'] == 'Require TOPdesk session acknowledgement')
        ack['onError'] = 'continueErrorOutput'
        connect(w, ack['name'], 'Compact TOPdesk error', 1)
        for status in ('success', 'error'):
            name = 'Record ' + status
            compact = 'Compact TOPdesk ' + status
            # Child ingestion may return hundreds of articles/attachments.
            # Release the lease exactly once, even for multi-item child outputs.
            w['nodes'].append(node(compact, 'code', {'jsCode': 'return [{json:{status:"' + status + '"}}];'}, 900, 2))
            body = '={{ JSON.stringify({day: $("Claim nightly run").first().json.day, owner: $("Claim nightly run").first().json.owner, status: "' + status + '"}) }}'
            w['nodes'].append(http(name, '/finish/topdesk', body, 1000))
            w['nodes'][-1].update(retryOnFail=True, maxTries=3, waitBetweenTries=1000)
            connect(w, 'Run existing TOPdesk ingest', compact, 0 if status == 'success' else 1)
            connect(w, compact, name)
            if status == 'success':
                w['nodes'].append(node('Require complete TOPdesk finish', 'code', {'jsCode':
                    "if($json.finished!==true||$json.status!=='success')throw new Error('TOPdesk run is incomplete or finish was not durably acknowledged');return $input.all();"}, 1250, 2))
                connect(w, name, 'Require complete TOPdesk finish')
        w['nodes'].append(node('Report TOPdesk failure', 'stopAndError',
                              {'errorMessage': 'TOPdesk nightly ingest failed; see child execution and dispatcher ledger.'}, 1250))
        connect(w, 'Record error', 'Report TOPdesk failure')
    return w


def main():
    # Print inactive, secret-free templates only. Never inspect/import live workflows.
    print(json.dumps([workflow('topdesk'), workflow('openbesluitvorming')], indent=2))


if __name__ == '__main__':
    main()
