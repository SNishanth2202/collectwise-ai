# CollectWise AI — The Polite Collector

> Recover Payments. Preserve Relationships.

CollectWise AI is an AI-powered payment collection platform that helps
distributors recover outstanding payments while maintaining healthy
business relationships with retailers.

Built for Problem Statement 5 — The Polite Collector, the platform uses
the Eve Agent SDK to understand retailer behaviour, analyse financial
records, and recommend personalised collection strategies.

## What Our Agent Does

- Analyses outstanding balances and payment history.
- Prioritises retailers based on payment risk and urgency.
- Generates personalised and respectful payment reminders.
- Handles disputed invoices and unverified payments.
- Creates target-based cash recovery strategies.
- Tracks payment promises and collection activities.
- Protects business relationships through communication safeguards.
- Requires human approval before sensitive actions.

The application includes seven retailer scenarios with a total
outstanding balance of ₹7,19,700, representing different real-world
payment collection challenges.

## Eve Features Used

| Eve Feature | Why We Used It |
|---|---|
| Agent Definition (`defineAgent`) | Defines the agent's behaviour and configuration. |
| Model Integration | Connects OpenAI GPT-4o-mini for contextual reasoning and decision-making. |
| Custom Tools | Enables access to retailer records, financial data and collection workflows. |
| Agent Instructions | Ensures polite, context-aware and relationship-sensitive communication. |
| Human Approval | Prevents unauthorised financial and sensitive communication actions. |
| Interactive Sessions | Supports natural-language conversations and multi-step workflows. |
| Mock Model | Provides a local development fallback when an external AI model is unavailable. |

Eve acts as the AI orchestration layer, while deterministic backend
services ensure financial accuracy and enforce business policies.

## Technology Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS
- **Backend:** Node.js, Express.js
- **Agent Framework:** Eve SDK v1.11.0
- **AI Model:** OpenAI GPT-4o-mini
- **Database:** SQLite
- **ORM:** Prisma
- **Validation:** Zod
- **Charts:** Recharts
- **Icons:** Lucide React

## How to Run

### 1. Prerequisites

- Node.js 24 or newer
- npm
- OpenAI API key with available API credits

### 2. Install Dependencies

Extract the ZIP file and open the project directory.

```bash
npm install --legacy-peer-deps
```

### 3. Configure Environment Variables

Create a `.env` file using `.env.example` as a reference.

For Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

For Linux or macOS:

```bash
cp .env.example .env
```

Configure the required environment variables before starting the
application.

### 4. Build Internal Packages

```bash
npm run build --workspace=packages/shared
npm run build --workspace=packages/financial-engine
npm run build --workspace=packages/policy-engine
npm run build --workspace=packages/domain
```

### 5. Initialise the Database

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

Database seeding loads the seven sample retailer scenarios.
Only seed the database when initialising the sample dataset.

### 6. Start the Application

Open three separate terminals from the project root.

**Terminal 1 — Backend**

```bash
npm run dev:api
```

**Terminal 2 — Eve AI Agent**

Ensure the OpenAI API key is available in the process environment.

For Windows PowerShell:

```powershell
$line = Get-Content .env | Where-Object {
    $_ -match '^OPENAI_API_KEY='
} | Select-Object -First 1

$env:OPENAI_API_KEY = (
    [string]$line -replace '^OPENAI_API_KEY=', ''
).Trim('"')

npm run dev:eve
```

For Linux or macOS, export the required environment variables
before running:

```bash
npm run dev:eve
```

**Terminal 3 — Frontend**

```bash
npm run dev:web
```

### 7. Access the Application

| Service | URL |
|---|---|
| Frontend | http://localhost:5173 |
| Backend | http://localhost:4000 |
| Health Check | http://localhost:4000/api/health |

For live Eve integration, configure `EVE_BASE_URL` with the
appropriate Eve server endpoint supported by the project.

Use the health endpoint to verify the active runtime mode
and Eve server connectivity.

## Environment Variables

Only environment variable names are listed below.
Actual credentials and secret values are not included.

### Application Configuration

- `DATABASE_URL`
- `PORT`
- `WEB_URL`
- `API_URL`
- `JWT_SECRET`
- `NODE_ENV`

### Eve and AI Configuration

- `EVE_RUNTIME_MODE`
- `EVE_BASE_URL`
- `EVE_AGENT_MODEL`
- `OPENAI_API_KEY`

### Alternative AI Providers (Optional)

- `AI_GATEWAY_API_KEY`
- `ANTHROPIC_API_KEY`

### Optional External Integrations

- `ENABLE_REAL_WHATSAPP`
- `WHATSAPP_CLOUD_API_TOKEN`
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
- `WHATSAPP_APP_SECRET`
- `ENABLE_RAZORPAY_TEST_MODE`
- `RAZORPAY_TEST_KEY_ID`
- `RAZORPAY_TEST_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET`
- `ENABLE_ACCOUNTING_SYNC`
- `ACCOUNTING_WEBHOOK_URL`

Refer to `.env.example` for the final configuration supported
by the application.

External integrations can remain disabled for local demonstration.

## Example Conversations

The following conversations illustrate the intended agent behaviour.

### Example 1 — Relationship-Sensitive Collection

**User:**

Arora General Store owes ₹1,85,000 and the payment is overdue
by 94 days. How should I approach them?

**Agent:**

Arora General Store has a history of delayed payments but
continues to make cash purchases.

I recommend a firm but respectful reminder, followed by a
discussion about partial payment or a structured repayment plan.

Suggested message:

"Hello, I hope business is going well. We wanted to follow up
regarding the outstanding balance of ₹1,85,000. Could we discuss
a convenient payment schedule? We value our continued business
relationship and would be happy to work towards a suitable
arrangement."

The message should be reviewed and approved before sending.

### Example 2 — Disputed Payment Handling

**User:**

Kapoor Kiryana owes ₹38,000 but has disputed ₹12,000 due
to a stock return. What should I do?

**Agent:**

The disputed amount should be investigated separately before
requesting full payment.

- Total outstanding: ₹38,000
- Disputed amount: ₹12,000
- Undisputed amount: ₹26,000

I recommend requesting payment of the undisputed ₹26,000
while coordinating with the accounts team to verify the
stock return.

This approach supports payment recovery without damaging
the retailer relationship.

## Safety and Responsible AI

CollectWise AI prioritises financial accuracy, respectful
communication and human oversight.

- Sensitive actions require human approval.
- Disputed amounts are handled separately.
- Unverified payments are not treated as confirmed settlements.
- Financial calculations follow deterministic business rules.
- External integrations can operate in simulation mode.
- API keys and sensitive credentials are never exposed
  in frontend code.

## Project Download

The complete CollectWise AI project is available as a ZIP file
in the Google Drive folder below.

**[Download CollectWise AI — Complete Project ZIP](https://drive.google.com/drive/folders/1JPCa7nWHzehNW8LWOiEC24ycUWZOeqS1?usp=sharing)**

Download and extract the ZIP file, then follow the installation
and setup instructions provided in this README.

## Submission

The submission contains the application source code, Eve agent
configuration, database schema, sample data, and setup instructions.

Generated dependencies, runtime caches, and confidential
environment files are excluded.

---

**Built for Problem Statement 5 — The Polite Collector**

**CollectWise AI | Recover Payments. Preserve Relationships.**
