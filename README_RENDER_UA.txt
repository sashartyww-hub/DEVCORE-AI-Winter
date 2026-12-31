DEVCORE AI — Render setup

1. In Render, select the repository DEVCORE-AI-Winter and branch main.
2. Language: Python 3
3. Build Command: pip install -r requirements.txt
4. Start Command: python server.py
5. Add these Environment Variables:
   DEVCORE_USERNAME = your chosen login name
   DEVCORE_PASSWORD = a long, unique password (do not share it)
6. Leave OLLAMA_HOST empty unless you have an Ollama server reachable from Render.
7. Deploy only after the two DEVCORE credentials are set.

IMPORTANT LIMITATIONS
- Local Windows mode remains available: START_DEVCORE.bat still runs server.py on 127.0.0.1 and uses local Ollama at 127.0.0.1:11434.
- On Render, 127.0.0.1 means the Render container, NOT your home PC. The hosted app can show its interface and save data, but AI replies require an Ollama endpoint reachable from Render, configured as OLLAMA_HOST. Do not expose your home Ollama port directly to the public internet.
- Render free filesystem is temporary. Data in data/state.json can be lost on restart/redeploy. Use a persistent disk or an external database before storing important memories/chats.
- The hosted service is protected with HTTP Basic Authentication using DEVCORE_USERNAME and DEVCORE_PASSWORD.
