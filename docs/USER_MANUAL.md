# DocuMind User Manual

DocuMind lets your team upload documents and ask questions about them. Answers are generated only from your workspace documents and include numbered source citations.

## 1. Open DocuMind

Open the deployed DocuMind URL or the local URL:

- Deployed: `https://your-documind-service.onrender.com`
- Local: `http://localhost:5173`

The sign-in page appears first.

![DocuMind sign-in page](./images/login.png)

## 2. Create a workspace account

1. Select **Create account**.
2. Enter your name.
3. Enter a workspace name.
4. Enter your email address.
5. Enter a password.
6. Select **Create workspace**.

The first account created for a workspace becomes its owner.

![Create account form](./images/create-account.png)

To use an existing account, enter your email and password on the **Sign in** tab.

## 3. Upload documents

1. Select **Documents** in the navigation menu.
2. Drag a file into the upload area, or select **Choose files**.
3. Choose a PDF, TXT, or MD file.
4. Wait for the status to become **ready**.

The upload area explains that personal identifiers are masked before indexing.

![Documents page](./images/documents.png)

For a quick test, upload:

```text
samples/acme-support-policy.md
```

When indexing finishes, the document appears with a **ready** status and a chunk count.

![Document ready for questions](./images/document-ready.png)

### Supported files

- PDF (`.pdf`)
- Plain text (`.txt`)
- Markdown (`.md`)

Large files may take longer to process. If a document shows a failed status, upload it again or use the reprocess action.

## 4. Ask a question

1. Select **Ask**.
2. Enter a question in the question box.
3. Select **Ask**.
4. Read the answer and review the numbered sources.

The answer includes:

- A response generated from the uploaded documents
- Numbered citation buttons
- A confidence percentage
- A source list containing the matching document text

Example question:

```text
How long do refunds take?
```

![A cited answer](./images/cited-answer.png)

If the answer says that the information could not be found, check that:

- The document is **ready**
- The question matches information in the document
- The document belongs to the current workspace

## 5. Use the review queue

Answers with low confidence or missing citations may be sent to the review queue.

Owners and administrators can:

- Open the review queue
- Read the proposed answer and source
- Approve the answer
- Reject the answer
- Add a review note

Approved answers are available for the workspace.

## 6. Manage members

Owners and administrators can use **Members** to:

- Invite a user by email
- Assign a role
- Change a member's role
- Remove a member

Available roles:

| Role | Typical access |
|---|---|
| Owner | Full workspace control |
| Admin | Manage documents, members, and reviews |
| Member | Upload documents and ask questions |
| Viewer | Read-only access |

## 7. Review the audit log

The **Audit log** records important actions, including:

- Account registration and sign-in
- Document uploads and deletion
- Questions asked
- Review decisions
- Member changes

Use the audit log to verify who performed an action and when it occurred.

## 8. Sign out

Use the account menu or sign-out control in the navigation area to end the current session.

After signing out:

- The browser no longer receives the refresh token
- The access token is removed from the app
- The user must sign in again to continue

## Troubleshooting

### The document stays queued or processing

Wait a few seconds and refresh the Documents page. If it remains stuck, use the reprocess action or upload the file again.

### The answer does not contain the expected information

- Confirm the document status is **ready**
- Check that the document text contains the requested information
- Rephrase the question using words from the document
- Upload a newer version of the document

### Sign-in fails

- Check the email address and password
- Confirm that the account was created in the same workspace
- Try the **Create account** tab if the account does not exist

### The deployed app is slow on the first request

A free Render service can sleep during inactivity. The first request after inactivity may take 30-60 seconds.

## Security notes

- Do not share passwords or API keys
- Use a strong password
- Only upload documents that your team is authorized to use
- Use separate workspaces for unrelated teams or clients
- Keep Azure OpenAI and database credentials in the hosting platform's environment settings
