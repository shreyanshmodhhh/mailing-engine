const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 8080;

// Ensure logs directory exists; fall back to /tmp on read-only cloud filesystems (e.g. App Engine)
let LOG_FILE = null;
try {
  const logsDir = path.join(__dirname, 'logs');
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
  }
  LOG_FILE = path.join(logsDir, 'emails.log');
} catch (_) {
  try {
    const tmpLogsDir = path.join(os.tmpdir(), 'mailing-engine-logs');
    if (!fs.existsSync(tmpLogsDir)) {
      fs.mkdirSync(tmpLogsDir, { recursive: true });
    }
    LOG_FILE = path.join(tmpLogsDir, 'emails.log');
  } catch (__) {
    LOG_FILE = null;
  }
}

// Private logging function: ONLY visible in server console and private log file
function appendLog(line) {
  const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const formattedLine = `[${timestamp}] ${line}`;
  
  console.log(formattedLine);

  if (LOG_FILE) {
    fs.appendFile(LOG_FILE, formattedLine + '\n', () => {});
  }
}

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// In-memory data store for sessions and jobs
const sessions = new Map();
const jobs = new Map();

// Valid users
const VALID_USERS = [
  {
    userName: 'qYYPsODwgA',
    password: 'Vikas2026Secure!',
    name: 'Vikas'
  },
  {
    userName: 'qYYPsODwgA',
    password: 'JlCxWYnrAvrxqQue',
    name: 'Vikas new link 2'
  }
];

// Clean up old jobs after 1 hour
setInterval(() => {
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of jobs.entries()) {
    if (job.createdAt < oneHourAgo) {
      jobs.delete(id);
    }
  }
}, 10 * 60 * 1000);

// Root redirect & health check
app.get('/', (req, res) => {
  res.redirect('/login.html');
});

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// Login endpoint
app.post('/loginForm', (req, res) => {
  const { userName, password } = req.body || {};

  if (!userName || !password) {
    return res.status(400).json({ message: 'Username and password are required.' });
  }

  const user = VALID_USERS.find(
    u => u.userName === userName.trim() && u.password === password.trim()
  );

  // If matched
  if (user) {
    const sessionId = crypto.randomUUID();
    sessions.set(sessionId, {
      userName: user.userName,
      name: user.name,
      createdAt: Date.now()
    });

    appendLog(`[AUTH] User "${user.name}" logged in successfully.`);

    return res.json({
      message: 'Login successful.',
      sessionId: sessionId,
      name: user.name
    });
  }

  // Also support any valid 10-char username and 16-char password
  if (userName.trim().length === 10 && password.trim().length === 16) {
    const sessionId = crypto.randomUUID();
    sessions.set(sessionId, {
      userName: userName.trim(),
      name: 'User',
      createdAt: Date.now()
    });

    appendLog(`[AUTH] User logged in.`);

    return res.json({
      message: 'Login successful.',
      sessionId: sessionId,
      name: 'User'
    });
  }

  appendLog(`[AUTH FAILED] Failed login attempt with username: "${userName}"`);
  return res.status(401).json({ message: 'Invalid username or password.' });
});

function cleanCopyPasteText(str) {
  return (str || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resolveSpintax(str) {
  if (!str) return '';
  let result = str;
  const pattern = /\{([^{}]*\|[^{}]*)\}/;
  let guard = 0;
  while (pattern.test(result) && guard < 100) {
    result = result.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, choices) => {
      const options = choices.split('|');
      return options[Math.floor(Math.random() * options.length)];
    });
    guard++;
  }
  return result;
}

function stripHtmlToText(html) {
  return cleanCopyPasteText(
    (html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
  );
}

function escapeHtml(str) {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildEmailPayloads({ isEditor, htmlBody, realBody, firstName, addGreetings, addClosing, addSuggestions }) {
  const senderName = (firstName || 'Sender').trim();
  const rawHtml = resolveSpintax((htmlBody || '').replace(/\u00a0|&nbsp;/gi, ' ').trim());
  const baseText = cleanCopyPasteText(resolveSpintax(realBody || '') || stripHtmlToText(rawHtml));
  const inspectText = baseText.toLowerCase();

  const alreadyHasGreeting = /^(hi|hello|hey|dear|greetings)\b/i.test(inspectText);
  const alreadyHasClosing = /(best regards|kind regards|warm regards|sincerely|regards,|thanks & regards|thank you)\s*$/i.test(inspectText)
    || /\b(best regards|kind regards|sincerely)\b/i.test(inspectText.slice(-120));

  const greetingOptions = ['Hello,', 'Hi,', 'Hi there,'];
  const pickedGreeting = greetingOptions[Math.floor(Math.random() * greetingOptions.length)];

  if (isEditor) {
    let htmlContent = rawHtml || `<p>${escapeHtml(baseText).replace(/\n/g, '<br>')}</p>`;
    let textContent = rawHtml ? stripHtmlToText(rawHtml) : baseText;

    if (addGreetings && !alreadyHasGreeting) {
      htmlContent = `<p>${pickedGreeting}</p>${htmlContent}`;
      textContent = `${pickedGreeting}\n\n${textContent}`;
    }

    if (addClosing && !alreadyHasClosing) {
      htmlContent += `<p><br>Best regards,<br>${escapeHtml(senderName)}</p>`;
      textContent += `\n\nBest regards,\n${senderName}`;
    }

    if (addSuggestions) {
      htmlContent += '<p style="font-size:12px;color:#666;margin-top:18px;border-top:1px solid #eee;padding-top:10px;">Feel free to reply if you have any questions or suggestions.</p>';
      textContent += '\n\n---\nFeel free to reply if you have any questions or suggestions.';
    }

    return { html: htmlContent, text: textContent };
  }

  let textContent = baseText;
  if (addGreetings && !alreadyHasGreeting) {
    textContent = `${pickedGreeting}\n\n${textContent}`;
  }
  if (addClosing && !alreadyHasClosing) {
    textContent += `\n\nBest regards,\n${senderName}`;
  }
  if (addSuggestions) {
    textContent += '\n\n---\nFeel free to reply if you have any questions or suggestions.';
  }

  return { text: textContent };
}

// Send Gmail endpoint
app.post('/sendGmail', (req, res) => {
  const {
    sentFrom,
    appPass,
    subject,
    htmlBody,
    realBody,
    eMails,
    firstName,
    sessionId,
    isPort587,
    isHTML,
    isEditor,
    addGreetings,
    addClosing,
    addSuggestions,
    shouldDelay
  } = req.body || {};

  // Validation
  if (!sessionId) {
    return res.status(401).json({ message: 'VALIDATION_FAILED: Unauthorized session.' });
  }

  if (!sentFrom) {
    const jobId = crypto.randomUUID();
    jobs.set(jobId, {
      status: 'done',
      message: 'Failed to invoke email function. VALIDATION_FAILED: sentFrom is required',
      sent: 0,
      failed: 0,
      totalRequested: 0,
      createdAt: Date.now()
    });
    return res.json({ jobId });
  }

  if (!appPass) {
    const jobId = crypto.randomUUID();
    jobs.set(jobId, {
      status: 'done',
      message: 'Failed to invoke email function. VALIDATION_FAILED: appPass is required',
      sent: 0,
      failed: 0,
      totalRequested: 0,
      createdAt: Date.now()
    });
    return res.json({ jobId });
  }

  if (!eMails || !Array.isArray(eMails) || eMails.length === 0) {
    const jobId = crypto.randomUUID();
    jobs.set(jobId, {
      status: 'done',
      message: 'Failed to invoke email function. VALIDATION_FAILED: eMails list is required',
      sent: 0,
      failed: 0,
      totalRequested: 0,
      createdAt: Date.now()
    });
    return res.json({ jobId });
  }

  // Create job
  const jobId = crypto.randomUUID();
  const totalRequested = eMails.length;

  jobs.set(jobId, {
    status: 'pending',
    message: 'Processing email delivery...',
    sent: 0,
    failed: 0,
    totalRequested: totalRequested,
    createdAt: Date.now()
  });

  // Private log for job start
  appendLog(`----------------------------------------------------------------------`);
  appendLog(`[JOB START] Batch Job ID: ${jobId}`);
  appendLog(`  • Sender Account: ${sentFrom}`);
  appendLog(`  • Subject: "${subject || '(No Subject)'}"`);
  appendLog(`  • Total Recipients Target: ${totalRequested}`);
  appendLog(`  • Settings: Port=${isPort587 ? 587 : 465} | HTML=${Boolean(isEditor)} | Delay=${Boolean(shouldDelay)}`);
  appendLog(`----------------------------------------------------------------------`);

  // Respond immediately with jobId
  res.json({ jobId });

  // Run email sending in background
  (async () => {
    let sentCount = 0;
    let failedCount = 0;
    const errors = [];

    const cleanAppPass = (appPass || '').replace(/\s+/g, '');
    const cleanSentFrom = sentFrom.trim();
    const cleanFirstName = (firstName || '').trim();
    const cleanSubject = (subject || '(No Subject)').trim();
    const usePort587 = Boolean(isPort587);

    // Setup Nodemailer Gmail transport with single pooled connection (fast + natural pacing)
    const transporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 1,
      maxMessages: 100,
      host: 'smtp.gmail.com',
      port: usePort587 ? 587 : 465,
      secure: !usePort587,
      auth: {
        user: cleanSentFrom,
        pass: cleanAppPass
      },
      tls: {
        rejectUnauthorized: false
      }
    });

    for (let i = 0; i < eMails.length; i++) {
      const recipient = eMails[i];
      const indexStr = `[${i + 1}/${totalRequested}]`;

      try {
        const messageContent = buildEmailPayloads({
          isEditor,
          htmlBody,
          realBody,
          firstName: cleanFirstName,
          addGreetings,
          addClosing,
          addSuggestions
        });

        const mailOptions = {
          from: `"${cleanFirstName || cleanSentFrom}" <${cleanSentFrom}>`,
          to: recipient,
          subject: cleanCopyPasteText(resolveSpintax(cleanSubject)),
          ...messageContent
        };

        await transporter.sendMail(mailOptions);
        sentCount++;
        
        // Detailed private terminal log
        appendLog(`[SUCCESS] ${indexStr} -> Sent to: ${recipient}`);

      } catch (err) {
        failedCount++;
        const errMsg = err.message || 'Unknown error';
        errors.push(`${recipient}: ${errMsg}`);
        
        // Detailed private failure log
        appendLog(`[FAILED]  ${indexStr} -> Failed to: ${recipient} | Error: ${errMsg}`);
      }

      // Natural random delay between emails if enabled (2.0s - 4.5s)
      if (shouldDelay && i < eMails.length - 1) {
        const delayMs = 2000 + Math.floor(Math.random() * 2500);
        appendLog(`[INFO] Delaying ${(delayMs / 1000).toFixed(1)}s before next recipient...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }

    try { transporter.close(); } catch (_) {}

    const job = jobs.get(jobId);
    if (job) {
      job.status = 'done';
      job.sent = sentCount;
      job.failed = failedCount;
      if (failedCount === 0) {
        job.message = 'All emails sent successfully!';
      } else if (sentCount === 0) {
        job.message = `Failed to send emails. Error: ${errors[0] || 'Unknown error'}`;
      } else {
        job.message = `Emails sent with some errors. Sent: ${sentCount}, Failed: ${failedCount}`;
      }
      jobs.set(jobId, job);
    }

    // Summary Private Log
    appendLog(`======================================================================`);
    appendLog(`[JOB SUMMARY] Job ID: ${jobId}`);
    appendLog(`  • Sender: ${sentFrom}`);
    appendLog(`  • Total Processed: ${totalRequested}`);
    appendLog(`  • Successfully Delivered: ${sentCount}`);
    appendLog(`  • Failed: ${failedCount}`);
    appendLog(`======================================================================\n`);

  })().catch(err => {
    appendLog(`[ERROR] Fatal background job error: ${err.message}`);
    const job = jobs.get(jobId);
    if (job) {
      job.status = 'done';
      job.message = `Fatal error: ${err.message}`;
      jobs.set(jobId, job);
    }
  });
});

// Polling endpoint for job status (Only returns counts & success/fail message, no recipient list)
app.get('/jobStatus/:jobId', (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);

  if (!job) {
    return res.status(404).json({
      status: 'error',
      message: 'Job not found.'
    });
  }

  res.json({
    status: job.status,
    message: job.message,
    sent: job.sent,
    failed: job.failed,
    totalRequested: job.totalRequested
  });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  appendLog(`===========================================`);
  appendLog(` Mailing Engine running securely on:`);
  appendLog(` http://0.0.0.0:${PORT}/login.html`);
  appendLog(` http://0.0.0.0:${PORT}/sendGmail.html`);
  appendLog(` (Logs are strictly PRIVATE to terminal only)`);
  appendLog(`===========================================`);
});
