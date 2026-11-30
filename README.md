# Bounce

Bounce is a tracker you host yourself for recurring chores and maintenance: the things that
come around every few days to every few months. It is a companion to
[Catch](https://github.com/iiloni/catch) (notes) and
[Throw](https://github.com/iiloni/throw) (projects), and it is meant to keep working on your
phone or laptop when you are offline.

Bounce is at its very start. This repository holds the workspace, the development stacks and
CI, with a page that reports whether it can reach its server. There is no release to install
yet.

## Work on Bounce

Bounce is a TypeScript project: a React web app and a Node server. The whole development
environment starts with one command in Docker, and each Git worktree gets its own stack.

```bash
./scripts/dev.sh up    # this checkout's stack; prints its URL
./scripts/dev.sh check # lint, typecheck, unit tests, build
```

**[Development guide](DEVELOPMENT.md)** covers setup, tests and how changes get merged.
[AGENTS.md](AGENTS.md) describes the code and its conventions, [WORKTREES.md](WORKTREES.md)
the parallel stacks, and [Pull requests and CI](docs/ci.md) the checks.

> [!NOTE]
> Bounce is not accepting external contributions at the moment. You are welcome to read the
> code, run it and fork it under the license below.

## AI development notice

Bounce is developed primarily with AI coding tools. The maintainer designs the product, its
frontend and its backend, and directs agents through implementation. Code quality is
validated through manual and automated testing and supplemental AI review.

## License

[MIT](LICENSE)
