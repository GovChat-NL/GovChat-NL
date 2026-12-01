"""Replay public pinned native sources in a temporary tree; mocked tests only."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
CHAT_FUNCTIONS = 'client/src/hooks/Chat/useChatFunctions.ts'
CHAT_FUNCTIONS_HASH = '50773e6d10f26bc25217e5465a742593e8aade3b47c0a7329bbeeee7073add27'


def node_program(program, image=None):
    """Optional isolated dependency image; repository mounted read-only."""
    command = ['node', '-'] if not image else [
        'docker', 'run', '--rm', '-i', '--network', 'none',
        '--mount', f'type=bind,source={ROOT},target=/repo,readonly',
        '-e', 'NODE_PATH=/app/node_modules', '--entrypoint', 'node', image, '-']
    result = subprocess.run(command, input=program, text=True, capture_output=True)
    if result.returncode:
        raise AssertionError('Native harness failed (diagnostic details suppressed)')
    print(result.stdout.strip())


def patched_sources(source_root):
    """Copy only native source files; never modify the supplied upstream tree."""
    helper = ROOT / 'scripts/patch-manual-native.js'
    metadata = subprocess.check_output(['node', '-e',
        'console.log(JSON.stringify(require(process.argv[1]).patches.map(p=>p.file)))',
        str(helper)], text=True)
    patch = ROOT / 'overlay/native/ChatForm.manual-composer.patch'
    targets = re.findall(r'^--- a/(.+)$', patch.read_text(encoding='utf-8'), re.M)
    files = sorted(set(json.loads(metadata) + targets + [CHAT_FUNCTIONS]))
    with tempfile.TemporaryDirectory(prefix='manual-native-') as directory:
        tree = Path(directory)
        for name in files:
            source = source_root / name
            assert source.is_file() and not source.is_symlink(), 'Missing or unsafe native source: ' + name
            target = tree / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
        subprocess.run(['node', str(helper), str(tree)], check=True, capture_output=True)
        subprocess.run(['node', str(ROOT / 'scripts/patch-manual-composer.js'), str(tree),
                        str(patch), str(ROOT / 'overlay/native/useManualComposer.ts')], check=True, capture_output=True)
        results = {name: (tree / name).read_text(encoding='utf-8') for name in targets}
        functions = (tree / CHAT_FUNCTIONS).read_bytes()
        assert hashlib.sha256(functions).hexdigest() == CHAT_FUNCTIONS_HASH, 'Pinned chat-functions fingerprint changed'
        for anchor in ['overrideFiles == null', 'if (overrideQuotes != null)', 'let manualSkills = overrideManualSkills;']:
            assert anchor in functions.decode('utf-8'), 'Native pending-context contract changed'
        print('PASS pinned source: entrypoints, combined composer fingerprints/context and unchanged chat-functions')
        return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-root', type=Path, default=os.environ.get('MANUAL_NATIVE_SOURCE_ROOT'),
                        help='Native source root from the pinned public v0.8.8 image (unpatched)')
    parser.add_argument('--node-image', default=os.environ.get('MANUAL_TEST_NODE_IMAGE'),
                        help='Optional dependency image containing TypeScript in /app/node_modules')
    args = parser.parse_args()
    if not args.source_root:
        parser.error('--source-root or MANUAL_NATIVE_SOURCE_ROOT is required')
    sources = patched_sources(Path(args.source_root))
    sources['client/src/components/Chat/useManualComposer.ts'] = (ROOT / 'overlay/native/useManualComposer.ts').read_text(encoding='utf-8')
    node_program('const ts = require("typescript"); const sources = ' + json.dumps(sources) + ''';
for (const [fileName, source] of Object.entries(sources)) {
  const result = ts.transpileModule(source, {fileName, compilerOptions: {jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
  if ((result.diagnostics || []).some(d => d.category === ts.DiagnosticCategory.Error)) throw Error('Native syntax failed');
}
console.log('PASS native TypeScript/TSX syntax (not full typecheck)');''', args.node_image)
    for source, harness in [
        (sources['client/src/hooks/Messages/useSubmitMessage.ts'], 'native-submit-harness.cjs'),
        (sources['client/src/components/Chat/useManualComposer.ts'], 'native-composer-harness.cjs'),
    ]:
        node_program('const SOURCE = ' + json.dumps(source) + ';\n' +
                     (ROOT / 'tests/manual' / harness).read_text(encoding='utf-8'), args.node_image)
    autosave = sources['client/src/hooks/Input/useAutoSave.ts']
    match = re.search(r'useEffect\(\(\) => \{\n(    // This useEffect is responsible for saving the current conversation\'s draft and[\s\S]*?)\n  \}, \[', autosave)
    assert match, 'Autosave switch-effect anchor changed'
    node_program('const SWITCH = ' + json.dumps(match.group(1)) + ';\n' +
                 (ROOT / 'tests/manual/native-autosave-harness.cjs').read_text(encoding='utf-8'), args.node_image)


if __name__ == '__main__':
    main()
