#!/bin/bash
set -e
cd "$(dirname "$0")/../.."

# Setup helper for developer onboarding
echo "========================================="
echo "  AI CRM Workspace Developer Setup"
echo "========================================="

# Verify Node version (v20+ recommended)
NODE_VER=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VER" -lt 20 ]; then
  echo "⚠️ Warning: Node.js version 20 or higher is recommended. Current version: $(node -v)"
fi

# Initialize/Verify Env files
echo "⚙️ Setting up environment files..."
if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
  echo "✅ Created backend/.env"
else
  echo "ℹ️ backend/.env already exists."
fi

if [ ! -f frontend/.env ]; then
  cp frontend/.env.example frontend/.env
  echo "✅ Created frontend/.env"
else
  echo "ℹ️ frontend/.env already exists."
fi

# Install dependencies
echo "📦 Installing backend dependencies..."
(cd backend && npm install)

echo "📦 Installing frontend dependencies..."
(cd frontend && npm install)

# Print completion details
echo "========================================="
echo "  Setup Completed Successfully! 🎉"
echo "========================================="
echo ""
echo "To start the application:"
echo "1. Start local infrastructure:"
echo "   docker-compose up -d"
echo ""
echo "2. Start the Backend API (NestJS + Fastify):"
echo "   cd backend && npm run start:dev"
echo ""
echo "3. Start the Frontend App (Next.js):"
echo "   cd frontend && npm run dev"
echo "========================================="
