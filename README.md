# ConnectHub
Needs Node 18+ and MongoDB.

Backend:  cd backend && npm install && cp .env.example .env (set JWT_SECRET) && npm start
Frontend: cd frontend && npm install && npm run dev, then open http://localhost:5173

Demo sign-in: alex@demo.local (also sarah@, michael@, emily@, david@), password = DEMO_PASSWORD in .env.
Demo data is for local use only. Leave DEMO_PASSWORD empty in production.

Test: sign in as two users in two browser windows, join the same meeting ID, try video, screen share, chat and whiteboard.
Camera access needs localhost or HTTPS. Video is peer-to-peer mesh (small groups); no TURN server or SFU.
