# Wisp live-call denoiser update

Unzip at your repo root (where index.html is):

    unzip -o wisp-denoiser-update.zip

Changed: js/calls.js, js/voice-worklet.js, index.html, call.css
New: js/call-denoiser.js, tests/denoiser/

Undo with git: git checkout -- js/calls.js js/voice-worklet.js index.html call.css
               rm -rf js/call-denoiser.js tests/denoiser
