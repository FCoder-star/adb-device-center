#!/usr/bin/env python3
"""Create a shareable source ZIP without local configuration or device data."""
import argparse
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    allowed = {'bin': {'.dart'}, 'public': {'.js', '.css', '.html'}, 'test': {'.dart', '.cjs'}, 'scripts': {'.py'}}
    files = [ROOT / name for name in ('README.md', 'AGENTS.md', 'start.command', '.gitignore')]
    for folder, suffixes in allowed.items():
        files.extend(p for p in (ROOT / folder).iterdir() if p.is_file() and p.suffix in suffixes and not p.is_symlink())
    files.append(ROOT / 'public/device-center.png')
    files.append(ROOT / '.device-center/tools/README.md')
    with zipfile.ZipFile(args.output, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            archive.write(path, Path('device-center') / path.relative_to(ROOT))
    print(f'Created {args.output}; local presets, captures, and tool binaries excluded.')


if __name__ == '__main__':
    main()
