#!/usr/bin/env python3
"""Collect public scholarly metadata for Yanli; never infer article findings.

Crossref docs: https://www.crossref.org/documentation/retrieve-metadata/rest-api/
arXiv docs: https://info.arxiv.org/help/api/user-manual.html

Examples:
  python scripts/collect_candidates.py --target 700 --output data/candidates.json
  python scripts/collect_candidates.py --mode daily --target 60 --exclude data/catalog.json --output data/daily-candidates.json

Original abstracts are staging material, not licensed-for-publication summaries.
Do not publish the staging JSON without a separate content/license review.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
from email.utils import parsedate_to_datetime
import html
import json
from pathlib import Path
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
USER_AGENT = 'YanliScholarlyReader/1.0 (public scholarly metadata collection; no full-text scraping)'

# A search hit still has to pass topic-specific textual relevance checks below.
QUERIES = [
    ('深海采矿与沉积物羽流', 'deep sea mining sediment plume'),
    ('深海采矿与沉积物羽流', 'deep seabed mining plume dispersion'),
    ('深海采矿与沉积物羽流', 'nodule collector sediment plume'),
    ('浮力羽流与射流', 'buoyant turbulent plume'),
    ('浮力羽流与射流', 'buoyant jet stratified'),
    ('浮力羽流与射流', 'dense plume crossflow'),
    ('浊流与颗粒输运', 'turbidity current sediment'),
    ('浊流与颗粒输运', 'gravity current particle laden'),
    ('浊流与颗粒输运', 'sediment settling turbulent flow'),
    ('分层流体与湍流', 'stratified turbulence mixing'),
    ('分层流体与湍流', 'density stratified shear flow'),
    ('PINN与物理约束学习', 'physics informed neural networks fluid flow'),
    ('PINN与物理约束学习', 'physics informed neural networks Navier Stokes'),
    ('PINN与物理约束学习', 'physics informed neural networks convection diffusion'),
    ('流体神经算子与数据驱动', 'neural operator fluid flow'),
    ('流体神经算子与数据驱动', 'Fourier neural operator Navier Stokes'),
    ('流体神经算子与数据驱动', 'data driven turbulence modeling'),
    ('流体神经算子与数据驱动', 'deep learning fluid dynamics'),
]

TOPIC_ORDER = list(dict.fromkeys(t for t, _ in QUERIES))
BAD = re.compile(r'\b(?:solar|coronal|galactic|astrophysic\w*|galax\w*|quasar\w*|active galactic|supernova\w*|traffic flow|cash flow|financial|stock market|cancer|tumou?r|drug delivery|blood flow|blood vessel|haemodynam\w*|hemodynam\w*|cardiovascular|arter\w*|vascular|aerodynamic noise|plasma|laser ablation|inkjet|ink-jet|printing|arc welding|welding|steelmaking|gas turbine|combustion|flame|wildfire|forest fire|diesel|combustor|bacter\w*|microbial|gene functions|oil spill|oil plume|aquitard|aquifer|groundwater|nonaqueous|supersonic|hypersonic|turbofan|mantle|volcan\w*|aerosol|ecotoxic\w*|toxicology|biological|biodiversity|microplastic\w*|nanofluid\w*|magnetohydrodynamic|food processing|drug|pharmac\w*)\b', re.I)
OFF_TOPIC = re.compile(r'\b(?:toxicolog\w*|biogeochem\w*|organic matter|organism\w*|octocoral|pollution duties|nonparties|unclos|quantum|landslide\w*|patient[\s-]*specific|magnetic dipole|chemosensory|odor|animating|rendering|geothermal|fractured reservoir|multilayer perceptron.{0,20}medical)\b', re.I)
NON_FLUID_TASK = re.compile(r'cosmolog|pulsar|protoplanet|intracluster|\bAGN\b|\b3C 84\b|Landau|retina|aortic|\bTAVI\b|heart|transformer prognostic|piezoelectric|heat pump load|laser-induced|slot-jet flames|jet bits|welding|shock-accelerated|bacterial|marine organisms|cerebrospinal|cytolog|angiograph|medical diagnos|clinical diagnos|microearthquake|ghost imaging|nanomaterials|molecular encapsulation|hydrogen storage|pharmaceutical|cell.*diagnos|diagnos.*cell', re.I)
DISTANT_APPLICATION = re.compile(r'kerosene|fire[\s-]*simulated|pool[\s-]*fire|vortex beams?|gaussian.{0,15}beams?|polycrystalline|full waveform inversion|carbon pump|carbon cycling|nutrient cycling|fluid identification|diagnostic performance', re.I)
NONPHYSICAL_FLOW = re.compile(r'\bMRI\b|epilep|pediatr|perivasc|perfusion|encephal|urban flow|pedestrian|crowd flow|traffic|economic|power[\s-]*flow|cash[\s-]*flow|network[\s-]*flow', re.I)
EXCLUDED_VENUES = re.compile(r'astronom|astrophys|neuropath|cardiol|ophthalm|cytolog|radiolog|medical|clinical|biomedical', re.I)
MIN_ABSTRACT_CHARS = 500
PLUME = re.compile(r'\b(?:plumes?|jets?)\b', re.I)
FLOW = re.compile(r'\b(?:flow\w*|fluid\w*|turbulen\w*|navier.?stokes|hydrodynam\w*|advection|convection|diffusion|pdes?|partial differential|burgers|darcy|transport)\b', re.I)
PINN = re.compile(r'physics[\s-]*(?:informed|constrained)|\bpinns?\b', re.I)
METHOD = re.compile(r'neural operator|fourier neural|deeponet|deep operator|machine learning|deep learning|data[\s-]*driven|neural network', re.I)
_request_lock = threading.Lock()
_last_request = 0.0


def utc_now():
    return dt.datetime.now(dt.timezone.utc).isoformat().replace('+00:00', 'Z')


def clean_text(value):
    if not isinstance(value, str):
        return ''
    value = re.sub(r'<[^>]+>', ' ', value)
    return re.sub(r'\s+', ' ', html.unescape(value)).strip()


def normalize_doi(value):
    value = urllib.parse.unquote(str(value or '')).strip()
    value = re.sub(r'^(?:https?://(?:dx\.)?doi\.org/|doi\s*:\s*)', '', value, flags=re.I)
    match = re.search(r'10\.\d{4,9}/\S+', value, re.I)
    return match.group(0).rstrip('.,;').lower() if match else ''


def title_key(title):
    title = html.unescape(title).lower()
    title = re.sub(r'[^\w\s]', '', title)
    return ' '.join(title.split())


def read_exclusions(paths):
    dois, titles = set(), set()
    seed_path = ROOT / 'seeds.js'
    if seed_path.exists():
        seed_text = seed_path.read_text(encoding='utf-8')
        dois.update(filter(None, (normalize_doi(x) for x in re.findall(r"doi:\s*'([^']*)'", seed_text))))
        titles.update(title_key(x) for x in re.findall(r"originalTitle:\s*'([^']*)'", seed_text))
    for raw_path in paths:
        path = Path(raw_path)
        if not path.exists():
            raise ValueError(f'Exclusion file does not exist: {path}')
        if path.suffix in ('.txt', '.csv'):
            for line in path.read_text(encoding='utf-8').splitlines():
                doi = normalize_doi(line)
                if doi:
                    dois.add(doi)
            continue
        if path.suffix in ('.js', '.mjs'):
            text = path.read_text(encoding='utf-8')
            dois.update(filter(None, (normalize_doi(x) for x in re.findall(r'''(?:doi|DOI)["']?\s*:\s*["']([^"']*)["']''', text))))
            continue
        payload = json.loads(path.read_text(encoding='utf-8'))
        if isinstance(payload, list):
            records = payload
        elif isinstance(payload, dict):
            records = payload.get('candidates', payload.get('papers', payload.get('state', {}).get('papers', [])))
        else:
            raise ValueError(f'Unsupported exclusion structure: {path}')
        for record in records:
            if not isinstance(record, dict):
                continue
            doi = normalize_doi(record.get('doi', record.get('DOI', '')))
            if doi:
                dois.add(doi)
            title = record.get('originalTitle') or record.get('title', '')
            if title:
                titles.add(title_key(title))
    return dois, titles


def request_json(url, timeout=35, attempts=3):
    global _last_request
    for attempt in range(attempts):
        with _request_lock:
            delay = 1.2 - (time.monotonic() - _last_request)
            if delay > 0:
                time.sleep(delay)
            _last_request = time.monotonic()
        try:
            request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'application/json'})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
                raise
            try:
                retry_after = float(error.headers.get('Retry-After', '5'))
            except ValueError:
                try:
                    deadline = parsedate_to_datetime(error.headers['Retry-After'])
                    retry_after = max(0, (deadline - dt.datetime.now(dt.timezone.utc)).total_seconds())
                except (ValueError, TypeError, KeyError):
                    retry_after = 5
            if retry_after > 180:
                raise RuntimeError(f'Crossref Retry-After is {retry_after:.0f}s; deferred beyond bounded retry budget') from error
            remaining = max(retry_after, 5 * (2 ** attempt))
            print(json.dumps({'httpStatus': error.code, 'retryAfterSeconds': remaining, 'attempt': attempt + 1}), flush=True)
            while remaining > 0:
                pause = min(30, remaining)
                time.sleep(pause)
                remaining -= pause
        except (TimeoutError, urllib.error.URLError):
            if attempt == attempts - 1:
                raise
            time.sleep(2 + attempt * 2)


def relevance(topic, title, abstract):
    # Publishers use several Unicode dashes, including in scientific key terms.
    title = re.sub(r'[\u2010-\u2015]', '-', title)
    abstract = re.sub(r'[\u2010-\u2015]', '-', abstract)
    text = f'{title} {abstract}'
    if BAD.search(title) or OFF_TOPIC.search(title) or NON_FLUID_TASK.search(title) or DISTANT_APPLICATION.search(title) or NONPHYSICAL_FLOW.search(title):
        return False
    if re.match(r'^(?:correction|corrigendum|erratum|retraction|retracted|editorial|reply to|comment on)\b', title, re.I):
        return False
    if topic == '深海采矿与沉积物羽流':
        mining = re.search(r'mining|nodule|polymetallic|seabed collector', text, re.I)
        marine = re.search(r'deep[\s-]*sea|deep[\s-]*seabed|abyssal|polymetallic|nodule|seafloor mining|ocean floor', text, re.I)
        marine_or_mining_title = re.search(r'mining|nodule|collector|deep[\s-]*sea|benthic|seafloor', title, re.I)
        transport_title = re.search(r'plume|turbidity|resuspens|dispers|settling|tailings|tailwater|erosion|sedimentation|sediment disturbance', title, re.I)
        return bool(mining and marine and marine_or_mining_title and transport_title)
    if topic == '浮力羽流与射流':
        return bool(PLUME.search(title) and re.search(r'buoyan|stratif|dense|density|crossflow|cross[\s-]*flow|turbulen|submerged|saline|impinging|round jet', title, re.I) and not BAD.search(text[:400]))
    if topic == '浊流与颗粒输运':
        current = re.search(r'turbidity current|gravity current|density current', title, re.I)
        sediment = re.search(r'sediment|particle[\s-]*laden|suspension|settling', title, re.I)
        return bool(current or (sediment and FLOW.search(title)))
    if topic == '分层流体与湍流':
        return bool(re.search(r'stratif', title, re.I) and re.search(r'turbulen|mixing|flow|fluid|stratified shear|internal wave', title, re.I))
    if topic == 'PINN与物理约束学习':
        return bool(PINN.search(title) and FLOW.search(text))
    if topic == '流体神经算子与数据驱动':
        return bool(METHOD.search(title) and FLOW.search(title))
    return False


def date_parts(item):
    for name in ('published-online', 'published', 'issued', 'published-print'):
        parts = (item.get(name) or {}).get('date-parts', [[]])[0]
        if parts and isinstance(parts[0], int):
            return parts
    return []


def normalize_crossref(item, topic, query, api_url):
    title = clean_text(' '.join(item.get('title', [])))
    abstract = clean_text(item.get('abstract', ''))
    doi = normalize_doi(item.get('DOI'))
    parts = date_parts(item)
    venue = clean_text(' '.join(item.get('container-title', [])))
    if not title or not doi or EXCLUDED_VENUES.search(venue) or not relevance(topic, title, abstract):
        return None
    if parts and parts[0] > dt.datetime.now(dt.timezone.utc).year:
        return None
    authors = [clean_text(' '.join(filter(None, [a.get('given'), a.get('family')]))) or a.get('name', '') for a in item.get('author', [])]
    related = []
    for relation_type, entries in (item.get('relation') or {}).items():
        for entry in entries:
            if isinstance(entry, dict) and entry.get('id-type') == 'doi':
                value = normalize_doi(entry.get('id'))
                if value:
                    related.append({'type': relation_type, 'doi': value})
    return {
        'id': 'doi:' + doi, 'doi': doi, 'title': title,
        'authors': [a for a in authors if a], 'year': parts[0] if parts else None,
        'publicationDateParts': parts, 'venue': venue,
        'publicationType': item.get('type', ''), 'url': 'https://doi.org/' + doi,
        'abstract': abstract, 'abstractAvailable': bool(abstract),
        'abstractSource': 'Crossref publisher-deposited metadata' if abstract else '',
        'licenses': [{'url': x.get('URL', ''), 'version': x.get('content-version', '')} for x in item.get('license', [])],
        'relations': related, 'topics': [topic], 'harvestedAt': utc_now(),
        'sources': [{'provider': 'Crossref', 'query': query, 'apiUrl': api_url, 'recordUrl': 'https://api.crossref.org/works/' + urllib.parse.quote(doi, safe=''), 'retrievedAt': utc_now()}],
        'citationCount': item.get('is-referenced-by-count', 0),
        'contentStatus': 'abstract-metadata-only' if abstract else 'metadata-only',
    }


def fetch_query(topic, query, rows, daily=False, since=None, only_abstracts=True, page=0):
    filters = ['type:journal-article', 'until-pub-date:' + dt.datetime.now(dt.timezone.utc).date().isoformat()]
    if only_abstracts:
        filters.append('has-abstract:true')
    if since:
        filters.append('from-pub-date:' + since)
    params = {'query.bibliographic': query, 'rows': rows, 'offset': page * rows, 'filter': ','.join(filters), 'select': 'DOI,title,author,published,published-online,issued,container-title,abstract,type,license,relation,is-referenced-by-count'}
    # Keep query relevance order inside a recent publication window. Sorting a
    # bibliographic search by date alone promotes weak, single-word matches.
    url = 'https://api.crossref.org/works?' + urllib.parse.urlencode(params)
    raw = request_json(url)
    items = (raw.get('message') or {}).get('items', [])
    accepted = [record for item in items if (record := normalize_crossref(item, topic, query, url)) and (not only_abstracts or len(record['abstract']) >= MIN_ABSTRACT_CHARS) and record['authors']]
    return accepted, {'topic': topic, 'query': query, 'page': page, 'provider': 'Crossref', 'retrieved': len(items), 'acceptedBeforeDedup': len(accepted), 'apiUrl': url, 'retrievedAt': utc_now()}


def dedupe(records, excluded_dois, excluded_titles):
    by_doi, by_title = {}, {}
    for record in records:
        doi, tkey = normalize_doi(record.get('doi')), title_key(record['title'])
        if doi in excluded_dois or tkey in excluded_titles:
            continue
        related_dois = {x['doi'] for x in record.get('relations', [])}
        if related_dois & excluded_dois:
            continue
        existing = by_doi.get(doi) or by_title.get(tkey)
        if existing:
            existing['topics'] = list(dict.fromkeys(existing['topics'] + record['topics']))
            for source in record['sources']:
                if not any(s['provider'] == source['provider'] and s['query'] == source['query'] for s in existing['sources']):
                    existing['sources'].append(source)
            if len(record.get('abstract', '')) > len(existing.get('abstract', '')):
                existing['abstract'] = record['abstract']
                existing['abstractAvailable'] = bool(record['abstract'])
            by_doi[doi] = existing
            continue
        # Explicit Crossref preprint/version relations take precedence over title differences.
        relation_match = next((by_doi[d] for d in related_dois if d in by_doi), None)
        if relation_match:
            relation_match['topics'] = list(dict.fromkeys(relation_match['topics'] + record['topics']))
            by_doi[doi] = relation_match
            continue
        by_doi[doi] = record
        by_title[tkey] = record
    return list({r['id']: r for r in by_doi.values()}.values())


def balanced_order(records, daily=False):
    def sort_key(record):
        parts = record.get('publicationDateParts', [])
        date_rank = tuple((parts + [0, 0, 0])[:3])
        # Abstract availability is important for later grounded Chinese cards.
        return (bool(record.get('abstract')), date_rank if daily else record.get('citationCount', 0), date_rank)
    bins = {topic: sorted([r for r in records if r['topics'][0] == topic], key=sort_key, reverse=True) for topic in TOPIC_ORDER}
    used, output = set(), []
    while any(bins.values()):
        for topic in TOPIC_ORDER:
            if not bins[topic]:
                continue
            record = bins[topic].pop(0)
            if record['id'] not in used:
                used.add(record['id'])
                output.append(record)
    return output


def write_output(path, records, queries, errors, args, excluded_dois):
    counts = {topic: sum(topic in r['topics'] for r in records) for topic in TOPIC_ORDER}
    payload = {
        'format': 'yanli-candidates', 'schemaVersion': 1,
        'generatedAt': utc_now(), 'mode': args.mode,
        'note': '入库采集时间与论文发表时间分开记录。候选摘要为原始元数据暂存，不是已生成的中文解读，未核实全文。不要直接将原始摘要批量公开。',
        'target': args.target, 'count': len(records), 'withAbstract': sum(bool(r['abstract']) for r in records),
        'selectionPolicy': 'recent-window relevance, then older backfill only if needed' if args.mode == 'daily' else 'relevance with topic-balanced ordering',
        'excludedKnownDois': len(excluded_dois), 'topicCounts': counts,
        'queries': queries, 'errors': errors, 'candidates': records,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + '.tmp')
    temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temp.replace(path)
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=['initial', 'daily'], default='initial')
    parser.add_argument('--target', type=int, default=700)
    parser.add_argument('--rows', type=int, default=120, help='Crossref hits per focused query (<=1000)')
    parser.add_argument('--workers', type=int, default=1, help='Default serial access; at most 3 parallel Crossref requests')
    parser.add_argument('--max-pages', type=int, default=4, help='If deduplication leaves too few records, retrieve later result pages; total offset must stay under 10000')
    parser.add_argument('--exclude', action='append', default=[])
    parser.add_argument('--published-since', default=None, help='Optional YYYY-MM-DD publication-date filter; not an ingestion-date filter')
    parser.add_argument('--recent-days', type=int, default=730, help='Daily mode searches this recent window first, then backfills if needed; ignored with explicit --published-since')
    parser.add_argument('--output', default=str(ROOT / 'data' / 'candidates.json'))
    parser.add_argument('--keep-all', action='store_true', help='Keep all accepted candidates, rather than truncate to target')
    args = parser.parse_args()
    if not 1 <= args.target <= 10000 or not 1 <= args.rows <= 1000 or not 1 <= args.workers <= 3 or not 1 <= args.max_pages <= 20 or args.rows * (args.max_pages - 1) > 10000 or not 1 <= args.recent_days <= 36500:
        parser.error('target 1..10000; rows 1..1000; workers 1..3; max-pages 1..20; recent-days 1..36500; maximum offset <=10000 required')
    if args.published_since:
        dt.date.fromisoformat(args.published_since)
    excluded_dois, excluded_titles = read_exclusions(args.exclude)
    output = Path(args.output)
    records, query_log, errors = [], [], []
    phases = [('requested-window', args.published_since)]
    if args.mode == 'daily' and not args.published_since:
        recent_since = (dt.datetime.now(dt.timezone.utc).date() - dt.timedelta(days=args.recent_days)).isoformat()
        phases = [('recent', recent_since), ('older-backfill', None)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        for phase, since in phases:
            if len(dedupe(records, excluded_dois, excluded_titles)) >= args.target:
                break
            for page in range(args.max_pages):
                if page and len(dedupe(records, excluded_dois, excluded_titles)) >= args.target:
                    break
                jobs = {pool.submit(fetch_query, topic, query, args.rows, args.mode == 'daily', since, True, page): (topic, query) for topic, query in QUERIES}
                for future in concurrent.futures.as_completed(jobs):
                    topic, query = jobs[future]
                    try:
                        batch, report = future.result()
                        records.extend(batch)
                        report['phase'] = phase
                        query_log.append(report)
                        print(json.dumps({'topic': topic, 'query': query, 'phase': phase, 'page': page, 'accepted': len(batch)}, ensure_ascii=False), flush=True)
                    except Exception as error:
                        errors.append({'topic': topic, 'query': query, 'phase': phase, 'page': page, 'error': str(error)[:400]})
                        print(json.dumps({'query': query, 'phase': phase, 'page': page, 'error': str(error)[:160]}, ensure_ascii=False), flush=True)
                    current = balanced_order(dedupe(records, excluded_dois, excluded_titles), args.mode == 'daily')
                    write_output(output, current, query_log, errors, args, excluded_dois)
    result = balanced_order(dedupe(records, excluded_dois, excluded_titles), args.mode == 'daily')
    if not args.keep_all:
        result = result[:args.target]
    summary = write_output(output, result, query_log, errors, args, excluded_dois)
    print(json.dumps({k: summary[k] for k in ['count', 'withAbstract', 'topicCounts', 'target']}, ensure_ascii=False), flush=True)
    if len(result) < args.target:
        print(f'Candidate shortfall: {len(result)} / {args.target}; no unrelated papers were substituted.', flush=True)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
