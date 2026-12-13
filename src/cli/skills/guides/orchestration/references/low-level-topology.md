# Low-level topology

```text
STUDIO terminal create --worktree active --title <task_name> --command "<agent_command>" --json
STUDIO terminal wait --terminal <handle> --for tui-idle --timeout-ms 60000 --json
STUDIO orchestration dispatch --task <task_id> --to <handle> --inject
```

To give a Task to a terminal or chat APIMes Studio did not start:

```text
STUDIO orchestration worker-start --task <task_id> --terminal <handle> --json
```
