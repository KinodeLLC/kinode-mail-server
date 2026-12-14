# Build Kinode Mail Server from source

[Project overview](../README.md) · [Windows installation](install-windows.md)

The supported build is the repository's [Build workflow](../.github/workflows/build.yml). It compiles hMailServer, stages the Kinode Mail source tracked in this same repository, creates one Windows installer, installs it on a clean test runner, and runs the native regression suite before publishing a downloadable artifact. No submodule checkout is needed.

## Use the CI build

1. Push a branch matching `feature/**`, `bugfix/**`, `techdebt/**`, or `codex/**`, or start the **Build** workflow manually from GitHub Actions. The default branch also builds on push.
2. Wait for the **Build**, **Tests**, and **Publish** jobs to pass. The Tests job installs the generated setup executable on a separate Windows runner before it runs the native suite.
3. Download the versioned `Kinode-Mail-Server-...-x64-Setup` artifact from the successful run. A formal GitHub release is created separately after review.

The workflow is the full recipe for native toolchains, pinned libraries, the Windows SDK, version stamping, signing, installer compilation, and tests. The webmail JavaScript suite runs before staging.

## Local prerequisites

Use a disposable Windows build host, not a live mail server. The native build can register or stop an installed hMailServer service, and its integration tests alter test domains and mailboxes.

- Windows x64 with Visual Studio 2026, the v142 C++ build tools and ATL, and the .NET desktop workload.
- Inno Setup 6.2.2, Perl 5, CMake, npm, and the Visual C++ redistributables required by the native build.
- Native third-party libraries pinned in the server projects: OpenSSL, Boost, PostgreSQL libpq, MariaDB Connector/C, and 7-Zip. The workflow builds or retrieves these with the scripts in `libraries/`.

An existing hMailServer installation is **not** needed to compile the combined installer. The separate integration-test job installs the built product on a clean runner.

## Check and stage webmail

From the repository root on the build host:

```powershell
Push-Location hmailserver\webmail
try {
    npm ci --ignore-scripts --no-audit --no-fund
    npm test
} finally {
    Pop-Location
}

.\build\test-kinode-mail-imports.ps1
.\build\stage-kinode-mail.ps1
```

Staging downloads pinned Node.js and WinSW binaries, verifies their SHA-256 hashes, installs the locked production npm packages, checks local JavaScript imports and licenses, and writes a source fingerprint. The staging script refuses an existing output directory so an old payload cannot silently enter a new installer. Use a clean checkout or a newly chosen staging path for each build.

## Compile the combined installer

After the native server and Administrator tools, third-party libraries, and redistributables are built as in the CI workflow, set the webmail source fingerprint and compile Inno Setup:

```powershell
. .\build\kinode-mail-source-fingerprint.ps1
$env:KINODE_MAIL_SOURCE_FINGERPRINT = Get-KinodeMailSourceFingerprint '.\hmailserver\webmail'
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" '.\hmailserver\installation\hMailServer64.iss'
```

The Inno script rejects a missing or mismatched staged fingerprint. It also requires the native build inputs and environment shown in the workflow; running this snippet by itself on a source checkout will not produce an installer.

## Test the result

Run the generated installer on a clean Windows machine or VM. Confirm both `hMailServer` and `KinodeMail` services start, first-run setup opens on loopback, and a test mailbox can sign in. Run the native regression suite only in a disposable environment: those tests can remove or change test domains and accounts. The CI Tests job performs the clean-install test automatically.

For native debug and historical hMailServer dependency notes, see the [upstream hMailServer build notes](upstream-hmailserver-notes.md). They are retained for reference; the combined installer follows the workflow above.
