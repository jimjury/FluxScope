"""FluxScope: the single application entry point (Python 3.8+)."""
from pathlib import Path
import argparse
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))


def main():
    parser = argparse.ArgumentParser(description='FluxScope · local inference observatory')
    parser.add_argument('command', nargs='?', default='serve',
                        choices=['serve', 'bundle', 'package', 'check'])
    parser.add_argument('--port', type=int, default=8879)
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--source-root', default=str(ROOT.parents[1]))
    args = parser.parse_args()
    if args.command == 'serve':
        from app.server import serve
        serve(args.port, not args.no_browser)
    elif args.command == 'bundle':
        from app.bundler import bundle
        bundle(Path(args.source_root))
    elif args.command == 'package':
        from app.bundler import package
        print(package())
    else:
        from app.bundler import check
        check()


if __name__ == '__main__':
    main()
