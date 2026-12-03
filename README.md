# Bounce

Bounce is a tracker you host yourself for recurring chores and maintenance: the things that
come around every few days to every few months. It is a companion to
[Catch](https://github.com/iiloni/catch) (notes) and
[Throw](https://github.com/iiloni/throw) (projects), and it is meant to keep working on your
phone or laptop when you are offline.

Bounce is at its very start. Accounts, invites, user administration, server backups and offline
sync work; there is nothing to track in them yet. There is no release to install yet. Admins back
up and restore the server as [Server backups](docs/backups.md) describes.

## Who can make an account

The first account made on a server is its admin's, so make it before anyone else can reach the
address. After that, `REGISTRATION` in `.env` decides:

- `closed`, the default: an account needs an invite link, which admins make under Settings,
  Users. A link is good for one account and seven days.
- `open`: anyone who reaches the server can make an account.

A closed server still honors the invites already handed out. Once they are revoked, used or
expired, nobody can join until an admin makes another. Deleting an admin revokes the invites
that admin made. An invite that is used, expired or
revoked is refused on an open server too.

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
