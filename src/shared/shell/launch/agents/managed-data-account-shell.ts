export const MANAGED_DATA_ACCOUNT_POSIX_RESTORE = `if [[ -n "\${APIMES_STUDIO_DATA_ACCOUNT_DATA_HOME:-}" ]]; then
  export XDG_DATA_HOME="\${APIMES_STUDIO_DATA_ACCOUNT_DATA_HOME}"
  export XDG_STATE_HOME="\${APIMES_STUDIO_DATA_ACCOUNT_STATE_HOME}"
  if [[ "\${APIMES_STUDIO_DATA_ACCOUNT_PROVIDER:-}" == opencode ]]; then
    export OPENCODE_AUTH_CONTENT=""
    export OPENCODE_DB="opencode.db"
  elif [[ "\${APIMES_STUDIO_DATA_ACCOUNT_PROVIDER:-}" == muse ]]; then
    if [[ -n "\${APIMES_STUDIO_DATA_ACCOUNT_CONFIG_HOME:-}" ]]; then
      export XDG_CONFIG_HOME="\${APIMES_STUDIO_DATA_ACCOUNT_CONFIG_HOME}"
    fi
    export TBH_CREDENTIAL_BACKEND="file"
    export META_API_KEY=""
  fi
fi`

export const MANAGED_DATA_ACCOUNT_POWERSHELL_RESTORE = `&{if($d=$env:APIMES_STUDIO_DATA_ACCOUNT_DATA_HOME){$env:XDG_DATA_HOME=$d;$env:XDG_STATE_HOME=$env:APIMES_STUDIO_DATA_ACCOUNT_STATE_HOME;if($c=$env:APIMES_STUDIO_DATA_ACCOUNT_CONFIG_HOME){$env:XDG_CONFIG_HOME=$c}switch($env:APIMES_STUDIO_DATA_ACCOUNT_PROVIDER){opencode{$env:OPENCODE_AUTH_CONTENT='';$env:OPENCODE_DB='opencode.db'}muse{$env:TBH_CREDENTIAL_BACKEND='file';$env:META_API_KEY=''}}}}`

export const MANAGED_DATA_ACCOUNT_FISH_RESTORE = `        if set -q APIMES_STUDIO_DATA_ACCOUNT_DATA_HOME; and test -n "$APIMES_STUDIO_DATA_ACCOUNT_DATA_HOME"
            set -gx XDG_DATA_HOME "$APIMES_STUDIO_DATA_ACCOUNT_DATA_HOME"
            set -gx XDG_STATE_HOME "$APIMES_STUDIO_DATA_ACCOUNT_STATE_HOME"
            if test "$APIMES_STUDIO_DATA_ACCOUNT_PROVIDER" = opencode
                set -gx OPENCODE_AUTH_CONTENT ''
                set -gx OPENCODE_DB opencode.db
            else if test "$APIMES_STUDIO_DATA_ACCOUNT_PROVIDER" = muse
                if set -q APIMES_STUDIO_DATA_ACCOUNT_CONFIG_HOME; and test -n "$APIMES_STUDIO_DATA_ACCOUNT_CONFIG_HOME"
                    set -gx XDG_CONFIG_HOME "$APIMES_STUDIO_DATA_ACCOUNT_CONFIG_HOME"
                end
                set -gx TBH_CREDENTIAL_BACKEND file
                set -gx META_API_KEY ''
            end
        end`
