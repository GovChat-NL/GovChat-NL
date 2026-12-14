#!/usr/bin/env python3
"""Render supported LibreChat v0.8.9 project/file-search settings, preserving overlays."""
import argparse
import copy
import os
from pathlib import Path

import yaml


def projects_config(source):
    config = copy.deepcopy(source)
    interface = config.setdefault('interface', {})
    interface['fileSearch'] = True
    interface['fileCitations'] = True
    projects = config.setdefault('projects', {})
    for key, value in [('maxFiles', 50), ('maxInstructionsLength', 16000),
                       ('maxDescriptionLength', 1000)]:
        projects.setdefault(key, value)
    return config


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if os.environ.get('GOVCHAT_MINIMAL_UI', '').lower() == 'true':
        parser.error('GOVCHAT_MINIMAL_UI=true disables file search; disable minimal UI first')
    data = projects_config(yaml.safe_load(args.source.read_text()))
    # Never print a rendered deployment config: it may contain secrets.
    args.output.write_text(yaml.safe_dump(data, sort_keys=False, allow_unicode=True))
    args.output.chmod(0o600)


if __name__ == '__main__':
    main()
