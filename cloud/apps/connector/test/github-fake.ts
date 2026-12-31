// A small GitHub REST API in memory: an app installation, its repositories, their issues, comments
// and labels; every request is recorded as `METHOD path` with its token and body.
type Comment = { id: number; body: string; user: { login: string }; created_at: string }
type Issue = {
  number: number
  title: string
  body: string
  state: string
  state_reason: string | null
  user: { login: string }
  labels: string[]
  pull?: true
  comments: Comment[]
}
export type FakeRepo = { id: number; full_name: string; labels: string[]; issues: Issue[] }
export type FakeCall = { method: string; path: string; token: string; body?: unknown }

export function fakeGitHub(repos: FakeRepo[], slug = 'test-app', login = 'wtj-0527') {
  const calls: FakeCall[] = []
  const tokens = new Map<string, { repos: number[] | null; write: boolean }>()
  let next = 1000
  let fail: number | null = null
  let onList: () => unknown = () => undefined
  let onName: (id: number) => unknown = () => undefined
  const at = () => new Date().toISOString()
  const request: typeof fetch = async (url, init) => {
    const u = new URL(String(url))
    const path = u.pathname
    const method = init?.method ?? 'GET'
    const token = String(new Headers(init?.headers).get('authorization') ?? '').replace(
      'Bearer ',
      ''
    )
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, path, token, ...(body ? { body } : {}) })
    const account = { login, id: 7 }
    if (path === '/login/oauth/access_token') {
      return Response.json({ access_token: 'user' })
    }
    if (path === '/user/installations') {
      return Response.json({
        total_count: 1,
        installations: [{ id: 10, app_id: 123, suspended_at: null, account }]
      })
    }
    if (path === '/user') {
      return Response.json(account)
    }
    if (path === '/app/installations/10') {
      return Response.json({ id: 10, app_id: 123, suspended_at: null, account })
    }
    if (path === '/user/installations/10/repositories') {
      return Response.json({ total_count: repos.length, repositories: repos })
    }
    if (path === '/app/installations/10/access_tokens') {
      const t = `tok${next++}`
      tokens.set(t, {
        repos: body?.repository_ids ?? null,
        write: body?.permissions?.issues === 'write'
      })
      return Response.json({ token: t, expires_at: '2999-01-01T00:00:00Z' })
    }
    const named = repos.find((r) => path === `/repositories/${r.id}`)
    if (named) {
      const answer = { id: named.id, full_name: named.full_name }
      const instead = await onName(named.id)
      return typeof instead === 'number' ? new Response(null, { status: instead }) : Response.json(answer)
    }
    if (path === '/installation/repositories') {
      const listed = repos.map(({ id, full_name }) => ({ id, full_name }))
      const answer = { total_count: listed.length, repositories: listed }
      await onList()
      return Response.json(answer)
    }
    const m =
      /^\/(?:repos\/([^/]+\/[^/]+)|repositories\/(\d+))\/(issues|labels)(?:\/(\d+))?(?:\/(comments|labels))?(?:\/(.+))?$/.exec(
        path
      )
    const repo = repos.find((r) => r.full_name === m?.[1] || String(r.id) === m?.[2])
    const grant = tokens.get(token)
    if (!m || !repo || !grant || (grant.repos && !grant.repos.includes(repo.id))) {
      return new Response(null, { status: 404 })
    }
    if (method !== 'GET' && !grant.write) {
      return new Response(null, { status: 403 })
    }
    if (m[3] === 'labels') {
      return Response.json(repo.labels.map((name) => ({ name })))
    }
    const issue = repo.issues.find((i) => i.number === Number(m[4]))
    if (!issue) {
      return new Response(null, { status: 404 })
    }
    const view = (c: Comment) => ({
      ...c,
      html_url: `https://github.com/${repo.full_name}/issues/${issue.number}#issuecomment-${c.id}`
    })
    if (!m[5]) {
      if (method === 'PATCH') {
        issue.state = body.state
        issue.state_reason = body.state_reason ?? null
      }
      return Response.json({
        number: issue.number,
        title: issue.title,
        body: issue.body,
        state: issue.state,
        state_reason: issue.state_reason,
        html_url: `https://github.com/${repo.full_name}/${issue.pull ? 'pull' : 'issues'}/${issue.number}`,
        created_at: '2026-12-01T00:00:00Z',
        comments: issue.comments.length,
        user: issue.user,
        labels: issue.labels.map((name) => ({ name })),
        ...(issue.pull ? { pull_request: {} } : {})
      })
    }
    if (m[5] === 'comments' && method === 'POST') {
      const comment = {
        id: next++,
        body: body.body,
        user: { login: `${slug}[bot]` },
        created_at: at()
      }
      issue.comments.push(comment)
      if (fail !== null) {
        const status = fail
        fail = null
        return new Response(null, { status })
      }
      return Response.json(view(comment), { status: 201 })
    }
    if (m[5] === 'comments') {
      const per = Number(u.searchParams.get('per_page') ?? 30)
      const page = Number(u.searchParams.get('page') ?? 1)
      return Response.json(issue.comments.slice((page - 1) * per, page * per).map(view))
    }
    if (method === 'POST') {
      issue.labels = [...new Set([...issue.labels, ...body.labels])]
    } else if (method === 'DELETE') {
      issue.labels = issue.labels.filter((l) => l !== decodeURIComponent(m[6] ?? ''))
    }
    return Response.json(issue.labels.map((name) => ({ name })))
  }
  return {
    request,
    calls,
    repos,
    /** Runs once GitHub knows what it will say a repository is called; a status it gives is said instead. */
    onName: (run: (id: number) => unknown) => {
      onName = run
    },
    /** Runs once GitHub knows which repositories it will list. */
    onList: (run: () => unknown) => {
      onList = run
    },
    writes: () =>
      calls.filter(
        (c) => c.method !== 'GET' && !c.path.startsWith('/app/') && !c.path.startsWith('/login/')
      ),
    /** The next comment is made, but its answer is this status, as when GitHub times out after posting. */
    failNextPost: (status: number) => {
      fail = status
    }
  }
}
