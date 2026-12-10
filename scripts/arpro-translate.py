#!/usr/bin/env python3
"""Translate only the published text exported by export-public.cjs.
No API keys, no Firebase writes, no arbitrary browser input, no paid requests.
Run with --plan to check whether models or translation work are needed.
"""
import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

TARGETS = ('de', 'hu', 'nl', 'it', 'fr', 'es', 'pt', 'ar', 'ja', 'tr', 'pl')
SCHEMA = 1
MAX_FILE = 16 * 1024 * 1024
MAX_TEXT = 30000
MAX_CHARS_PER_LANGUAGE = 120000


def key_for(text, language):
    # Match Node's UTF-8 conversion, including invalid UTF-16 surrogate characters.
    raw = (language + '\0' + text).encode('utf-16-le', 'surrogatepass').decode('utf-16-le', 'replace').encode('utf-8')
    return hashlib.sha256(raw).hexdigest()


def read_json(path):
    if path.stat().st_size > MAX_FILE:
        raise ValueError(f'File exceeds {MAX_FILE} bytes: {path.name}')
    return json.loads(path.read_text(encoding='utf-8'))


def load_source(path):
    data = read_json(path)
    if data.get('schema') != SCHEMA or data.get('source') != 'en' or not isinstance(data.get('texts'), list):
        raise ValueError('Invalid source export')
    if set(data.get('targets', [])) != set(TARGETS):
        raise ValueError('Website and worker language lists differ')
    if not all(isinstance(t, str) for t in data['texts']):
        raise ValueError('Unexpected public text type')
    return list(dict.fromkeys(t for t in data['texts'] if t.strip()))


def load_cache(path, language):
    if not path.exists():
        return {}
    data = read_json(path)
    if data.get('schema') != SCHEMA or data.get('language') != language or not isinstance(data.get('entries'), dict):
        raise ValueError(f'Invalid cache for {language}; refusing to overwrite it')
    return {k: v for k, v in data['entries'].items() if re.fullmatch('[a-f0-9]{64}', k) and isinstance(v, str) and v.strip() and len(v) <= 50000}


def desired(texts, language):
    return {key_for(t, language): t for t in texts}


def chunks(text, limit=850):
    # Keep paragraph breaks and break long paragraphs at whitespace when possible.
    for part in re.split(r'(\r\n|\n|\r)', text):
        if not part.strip():
            yield part, False
            continue
        while len(part) > limit:
            boundary = max(part.rfind(' ', 0, limit + 1), part.rfind('\t', 0, limit + 1))
            if boundary <= 0:
                boundary = limit
            yield part[:boundary], True
            part = part[boundary:]
            match = re.match(r'^\s+', part)
            if match:
                yield match.group(0), False
                part = part[match.end():]
        if part:
            yield part, bool(part.strip())


def translate_text(text, translate):
    output = []
    for part, translatable in chunks(text):
        if not translatable:
            output.append(part)
            continue
        translated = translate(part)
        if not isinstance(translated, str) or not translated.strip():
            raise ValueError('Empty model result')
        output.append(translated)
    result = ''.join(output)
    if not result.strip() or len(result) > 50000:
        raise ValueError('Invalid model result')
    return result


def argos_translator(language):
    from argostranslate import package, translate
    installed = package.get_installed_packages()
    if not any(p.from_code == 'en' and p.to_code == language for p in installed):
        package.update_package_index()
        model = next((p for p in package.get_available_packages() if p.from_code == 'en' and p.to_code == language), None)
        if model is None:
            raise RuntimeError(f'No English-to-{language} model in Argos package index')
        package.install_from_path(model.download())
    source = next((p for p in translate.get_installed_languages() if p.code == 'en'), None)
    target = next((p for p in translate.get_installed_languages() if p.code == language), None)
    route = source.get_translation(target) if source and target else None
    if route is None:
        raise RuntimeError(f'Could not initialize model for {language}')
    return route.translate


def update_language(texts, language, cache_dir, factory=argos_translator):
    path = cache_dir / f'{language}.json'
    old = load_cache(path, language)
    current = desired(texts, language)
    result = {k: old[k] for k in current if k in old}
    missing = [(k, t) for k, t in current.items() if k not in result and len(t) <= MAX_TEXT]
    failures = 0
    if missing:
        translate = None
        used = 0
        for k, text in missing:
            if used + len(text) > MAX_CHARS_PER_LANGUAGE:
                continue
            if translate is None:
                try:
                    translate = factory(language)
                except Exception as exc:
                    print(f'{language}: model unavailable ({type(exc).__name__})', file=sys.stderr)
                    failures += 1
                    break
            used += len(text)
            try:
                result[k] = translate_text(text, translate)
            except Exception as exc:
                failures += 1
                print(f'{language}: text {k[:12]} failed ({type(exc).__name__})', file=sys.stderr)
    if result != old or not path.exists():
        cache_dir.mkdir(parents=True, exist_ok=True)
        data = json.dumps({'schema': SCHEMA, 'language': language, 'entries': result}, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n'
        if len(data.encode('utf-8')) > MAX_FILE:
            raise ValueError('Translation cache exceeds server size limit')
        temp = path.with_suffix('.tmp')
        temp.write_text(data, encoding='utf-8')
        os.replace(temp, path)
    remaining = len(current) - len(result)
    print(f'{language}: {len(result)}/{len(current)} texts ready; {remaining} pending; {failures} errors', file=sys.stderr)
    return failures, remaining


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--cache', type=Path, required=True)
    parser.add_argument('--language', choices=TARGETS)
    parser.add_argument('--plan', action='store_true')
    args = parser.parse_args()
    texts = load_source(args.source)
    if args.plan:
        # Print only a machine-readable boolean. A deletion also requires a cache update.
        changed = False
        for language in TARGETS:
            path = args.cache / f'{language}.json'
            old = load_cache(path, language)
            wanted = desired(texts, language)
            changed |= (not path.exists() or bool(set(old)-set(wanted)) or any(k not in old and len(t)<=MAX_TEXT for k,t in wanted.items()))
        print('true' if changed else 'false')
        return 0
    if args.language is None:
        parser.error('--language is required unless using --plan')
    failures, remaining = update_language(texts, args.language, args.cache)
    return 2 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
