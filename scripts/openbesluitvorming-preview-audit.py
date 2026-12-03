"""Read-only, full-collection preview-context audit. Never fetches vectors/text."""
import argparse
import collections
import datetime
import json
import os
import re
import urllib.parse
import urllib.request

UUID = r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
REFERENCE = re.compile(r'^(meeting|motion):ibabs:provincie:provincie_limburg:(' + UUID + ')$', re.I)
DOCUMENT = re.compile(r'^document:ibabs:provincie:provincie_limburg:(' + UUID + ')$', re.I)
FIELDS = ['source_id', 'source_key', 'entity_type', 'meeting_id', 'referenced_by',
          'classification', 'document_type', 'public_url', 'original_url',
          'original_download_url', 'entity_detail.meetingId', 'entity_detail.sourceUrl',
          'source_payload.is_referenced_by', 'source_payload.original_url',
          'source_payload.public_url', 'source_payload.classification']


def classify(payload):
    detail = payload.get('entity_detail') or {}
    source = payload.get('source_payload') or {}
    references = [payload.get('meeting_id'), payload.get('referenced_by'),
                  detail.get('meetingId'), source.get('is_referenced_by')]
    matches = [REFERENCE.fullmatch(r) for r in references if isinstance(r, str)]
    kinds = {m[1].lower() for m in matches if m}
    document = DOCUMENT.fullmatch(payload.get('source_id') or '')
    previews = []
    if document:
        pattern = re.compile(r'^https://limburg\.bestuurlijkeinformatie\.nl/(Agenda|Reports)/Document/'
                             + UUID + r'\?documentId=' + document[1] + r'(?:&[^#]*)?$', re.I)
        for value in [payload.get('public_url'), payload.get('original_url'),
                      source.get('public_url'), source.get('original_url'), detail.get('sourceUrl')]:
            if isinstance(value, str) and (match := pattern.fullmatch(value)):
                previews.append(match[1].lower())
    outcome = ('existing_preview' if previews else
               'meeting_reference' if document and 'meeting' in kinds else
               'motion_reference' if document and 'motion' in kinds else 'missing_preview_context')
    return outcome, kinds, references


def audit(request, collection, sample_limit=3):
    scope = {'must': [{'key': 'source_key', 'match': {'value': 'provincie_limburg'}},
                      {'key': 'entity_type', 'match': {'value': 'Document'}}]}
    path = '/collections/' + urllib.parse.quote(collection, safe='') + '/points'
    before = request(path + '/count', {'filter': scope, 'exact': True})['result']['count']
    counts = collections.Counter()
    kinds_count = collections.Counter()
    categories = collections.defaultdict(collections.Counter)
    samples = collections.defaultdict(list)
    identities = set()
    duplicate_ids = 0
    offset = None
    pages = 0
    example = None
    while True:
        body = {'filter': scope, 'limit': 256, 'with_payload': FIELDS, 'with_vector': False}
        if offset is not None:
            body['offset'] = offset
        result = request(path + '/scroll', body)['result']
        pages += 1
        for point in result['points']:
            p = point['payload']
            identity = p.get('source_id')
            duplicate_ids += int(identity in identities)
            identities.add(identity)
            outcome, kinds, references = classify(p)
            counts[outcome] += 1
            for kind in kinds:
                kinds_count[kind] += 1
            raw_meeting = p.get('meeting_id')
            kinds_count['meeting_id_nonempty'] += int(bool(raw_meeting))
            kinds_count['organization_reference'] += int(any(isinstance(r, str) and r.startswith('organization:') for r in references))
            labels = p.get('classification') or (p.get('source_payload') or {}).get('classification') or p.get('document_type') or ['Unknown']
            labels = [labels] if isinstance(labels, str) else labels
            # A document can have multiple category labels; overall totals remain disjoint.
            for label in set(labels):
                categories[label][outcome] += 1
                if outcome == 'missing_preview_context' and len(samples[label]) < sample_limit:
                    samples[label].append({'source_id': identity, 'references': references})
            if identity == 'document:ibabs:provincie:provincie_limburg:576fd279-fc64-456e-a319-db10aba1b4cf':
                example = p
        offset = result.get('next_page_offset')
        if offset is None:
            break
    after = request(path + '/count', {'filter': scope, 'exact': True})['result']['count']
    total = sum(counts.values())
    return {'audited_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'collection': collection, 'source_key': 'provincie_limburg', 'total_points': total,
            'count_before': before, 'count_after': after, 'pages': pages,
            'full_scan_count_consistent': before == after == total,
            'unique_source_ids': len(identities), 'duplicate_source_ids': duplicate_ids,
            'disjoint_outcomes': dict(counts),
            'percentages': {k: round(v * 100 / total, 4) if total else 0 for k, v in counts.items()},
            'overlapping_reference_counts': dict(kinds_count),
            'categories': {k: dict(v) for k, v in sorted(categories.items())},
            'missing_samples': dict(samples), 'reported_example': example,
            'limitations': 'Read-only scroll, not a transactional snapshot; unchanged count does not prove unchanged payloads. Categories and reference kinds may overlap.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--collection', required=True)
    args = parser.parse_args()
    base = os.getenv('OBV_QDRANT_URL', os.getenv('QDRANT_URL', 'http://qdrant:6333')).rstrip('/')
    key = os.getenv('OBV_QDRANT_API_KEY', os.getenv('QDRANT_API_KEY', ''))

    def request(path, body):
        headers = {'Content-Type': 'application/json'}
        if key:
            headers['api-key'] = key
        req = urllib.request.Request(base + path, json.dumps(body).encode(), headers, method='POST')
        with urllib.request.urlopen(req, timeout=60) as response:
            return json.load(response)

    print(json.dumps(audit(request, args.collection), ensure_ascii=True, indent=2))


if __name__ == '__main__':
    main()
