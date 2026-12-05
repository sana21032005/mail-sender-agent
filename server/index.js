import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';
import { handleUserRequest } from './agent.js';

// ---------------------------------------------------------------
// 1. Express configuration
// ---------------------------------------------------------------

const app = express();

const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:5173',
}));

app.use(express.json());

// ---------------------------------------------------------------
// 2. Supabase configuration
// ---------------------------------------------------------------

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// ---------------------------------------------------------------
// 3. Email logging function
// ---------------------------------------------------------------

async function logEmail(record) {
  try {
    const { error } = await supabase
      .from('email_logs')
      .insert(record);

    if (error) {
      console.error('Supabase insert failed:', error.message);
      return false;
    }

    return true;

  } catch (error) {
    console.error('Email logging error:', error.message);
    return false;
  }
}

// ---------------------------------------------------------------
// 4. Health check route
// ---------------------------------------------------------------

app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Mail Sender Agent API is running.',
    service: 'Resend + Google ADK + Supabase',
  });
});

// ---------------------------------------------------------------
// 5. Send email route
// ---------------------------------------------------------------

app.post('/api/send-email', async (req, res) => {

  try {

    const { context } = req.body;

    // Validate user input
    if (
      !context ||
      typeof context !== 'string' ||
      context.trim() === ''
    ) {
      return res.status(400).json({
        success: false,
        error: 'A valid "context" string is required.',
      });
    }

    // Execute AI email agent
    const result = await handleUserRequest(context.trim());

    // Extract generated email information
    const email = result.email || {};

    // Save email details in Supabase
    const logged = await logEmail({

      mail_id: email.recipientEmail ?? null,

      content: email.body ?? null,

      sent_status: result.emailSent,

    });

    // Return API response
    return res.status(200).json({

      success: result.emailSent,

      data: result.reply,

      email: {
        recipient: email.recipientEmail ?? null,
        subject: email.subject ?? null,
        body: email.body ?? null,
      },

      error: result.toolError,

      logged,

    });

  } catch (error) {

    console.error('Error executing email agent:', error);

    // Log failed request
    await logEmail({
      mail_id: null,
      content: null,
      sent_status: false,
    });

    return res.status(500).json({

      success: false,

      error: 'An error occurred while processing the email request.',

      details: error.message,

    });

  }

});

// ---------------------------------------------------------------
// 6. Start server
// ---------------------------------------------------------------

app.listen(PORT, '0.0.0.0', () => {

  console.log(`Server listening on port ${PORT}`);

  console.log('Mail Sender Agent is ready.');

});