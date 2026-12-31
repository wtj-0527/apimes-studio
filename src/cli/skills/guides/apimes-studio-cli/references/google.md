# Bots: Google

Google commands (Gmail, Calendar, Drive, Docs, Sheets, Contacts) act **as your owner**, like `STUDIO linear`.

## Commands

<!-- oxfmt-ignore -->
| Job | Command |
| --- | --- |
| Check Google status and enabled services | `STUDIO google status`; off until your owner turns it on (`STUDIO bot connectors --offer google` asks), then works as your owner |
| Connect Google when your owner asks | `STUDIO bot connectors --offer google`: shows a Connect card using the Google already set up on this computer |
| Show or change default Google account | `STUDIO google default` / `STUDIO google default <email>` (one of the connected accounts) |
| Set up Google from scratch (setup card asked, or `--offer google` says Google isn't set up here) | `STUDIO skills get apimes-studio-cli --reference google-setup` first, then `STUDIO bot google-setup show` |
| Search or read Gmail | `STUDIO gmail search "<Gmail search>"`, then `STUDIO gmail read <gmail:thread:…>` (`--offset` pages long threads; `--download <gmail:att:…>` saves attachments). Search leaves out Spam and Trash: before you say a mail doesn't exist, search again with `in:anywhere` |
| Draft, reply to, or forward Gmail | `STUDIO gmail draft --to <email> --subject '<text>' --body-file -` (`--reply-to <gmail:msg:…> [--reply-all]`, `--forward <msg>`, `--draft <ref>` to revise after feedback). `STUDIO gmail trash-draft <ref>` moves a draft to Trash: only one you made that a new one replaces, or one the person wants gone |
| Send Gmail | `STUDIO gmail send <gmail:draft:…>` only when the person asked you to send it; otherwise leave the draft for your owner. Automations draft unless told to send. |
| Archive, mark read, or label Gmail | `STUDIO gmail archive\|mark-read <refs>`, `STUDIO gmail label <refs> --add <label> --remove <label>` (not spam: `--add Inbox` takes mail out of Spam) |
| Read Calendar | `STUDIO calendar list [--from <day> --to <day>]`, `STUDIO calendar get <ref>`, `--calendars` lists shared ones (times use the calendar's zone shown after "Now:") |
| Find a time and book a meeting | `STUDIO calendar suggest-time --with <emails> --duration 30m`, then `STUDIO calendar create --title '...' --start <time> --with ...` (`--meet` only when asked; guests are emailed unless `--no-notify`) |
| Move, cancel, or answer a Calendar event | `STUDIO calendar update <ref> --start <time>` (`--start <day> --all-day` makes it all-day), `STUDIO calendar delete <ref>`, `STUDIO calendar respond <ref> accept\|decline\|maybe` (one occurrence unless `--series`) |
| Find someone's email by name | `STUDIO contacts find '<name>'` (with several matches, ask which one) |
| Find, read, or download Drive files | `STUDIO drive search '<words>' [--in <folder>]`, `STUDIO drive list <folder>`, `STUDIO drive read <file>` (Docs, Sheets, Slides, and PDFs as text), `STUDIO drive read --download <file>` saves it |
| Upload, file, or share Drive files | `STUDIO drive upload <path> [--folder <folder>] [--convert]`, `STUDIO drive mkdir '<name>'`, `STUDIO drive move <file> <folder>`, `STUDIO drive share <file> --with <emails> --role reader\|commenter\|writer` |
| Read or create a Google Doc | `STUDIO docs read <doc>` (includes comments and pending suggestions), `STUDIO docs create '<title>' --body-file <md>`, `STUDIO docs append <doc> --body-file <md>` |
| Proofread, edit, or comment on a Google Doc | `STUDIO docs replace <doc> --pairs-file - --suggest` with `[{"old":"exact text","new":"fix"}]` so your owner accepts or rejects each fix (copy `old` verbatim from `docs read`); `STUDIO docs comment <doc> --on '<exact quote>' --body '<text>'` notes without editing |
| Read or write a Google Sheet | `STUDIO sheets read <sheet> [--tab '<name>'] [--range A1:F50]`, `STUDIO sheets write\|append <sheet> --values '[[...]]'`, `STUDIO sheets upsert <sheet> --key <column> --values ...`, `STUDIO sheets create '<title>'` |

## Attribution

When someone other than your owner asked, `STUDIO gmail draft`, `STUDIO calendar create`, and `STUDIO docs comment` automatically end what you write with `"asked by <name> via <you>"`, and `STUDIO drive share` puts it in the invite email.
