#!/usr/bin/env python3
"""Run portable checks; opt into browser tests and Android SDK fixtures."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', action='store_true', help='Require Playwright UI tests')
    parser.add_argument('--fixtures', type=Path, help='Generated APK/AAB fixture directory')
    args = parser.parse_args()
    dart = os.environ.get('DEVICE_CENTER_DART') or shutil.which('dart')
    node = shutil.which('node')
    if not dart or not node:
        parser.error('Dart and Node.js must be installed (or set DEVICE_CENTER_DART).')
    # Flutter wrappers may update their SDK cache; this project only needs Dart.
    sdk_dart = Path(dart).resolve().parent / 'cache/dart-sdk/bin/dart'
    if sdk_dart.is_file():
        dart = str(sdk_dart)
    checks = [('Dart analysis', [dart, '--suppress-analytics', 'analyze', 'bin', 'test'])]
    checks += [(p.name, [dart, str(p.relative_to(ROOT))]) for p in sorted((ROOT / 'test').glob('*_test.dart')) if p.name != 'android_artifacts_integration_test.dart']
    checks += [(p.name + ' syntax', [node, '--check', str(p.relative_to(ROOT))]) for p in sorted((ROOT / 'public').glob('*.js'))]
    js_tests = [str(p.relative_to(ROOT)) for p in sorted((ROOT / 'test').glob('*_test.cjs')) if args.browser or not p.name.endswith('_ui_test.cjs')]
    checks.append(('Node tests', [node, '--test', *js_tests]))
    if args.fixtures:
        checks.append(('APK/AAB integration', [dart, 'test/android_artifacts_integration_test.dart', str(args.fixtures.resolve())]))
    failures = []
    for label, command in checks:
        try:
            result = subprocess.run(command, cwd=ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180)
            passed = result.returncode == 0
            print(f'{"PASS" if passed else "FAIL"} {label}', flush=True)
            if not passed:
                print(result.stdout, flush=True)
                failures.append(label)
        except subprocess.TimeoutExpired:
            print(f'FAIL {label}: exceeded 180 seconds', flush=True)
            failures.append(label)
    if not args.browser:
        print('SKIP browser tests: use --browser with Playwright and Chromium.')
    if not args.fixtures:
        print('SKIP APK/AAB integration: use --fixtures /path/to/generated/fixtures.')
    print(f'{len(checks) - len(failures)}/{len(checks)} checks passed.')
    return bool(failures)


if __name__ == '__main__':
    sys.exit(main())
