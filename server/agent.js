import 'dotenv/config';
console.log(
  "Resend API key loaded:",
  !!process.env.RESEND_API_KEY
);
import { z } from 'zod';
import { Resend } from 'resend';

import {
  FunctionTool,
  Gemini,
  InMemoryRunner,
  LlmAgent,
  isFinalResponse,
  stringifyContent,
} from '@google/adk';

// ---------------------------------------------------------------
// 1. Resend configuration
// ---------------------------------------------------------------

const resend = new Resend(process.env.RESEND_API_KEY);

const senderName = process.env.MAIL_FROM_NAME || 'Mail Agent';
const senderEmail = process.env.MAIL_FROM || 'onboarding@resend.dev';

const sender = `${senderName} <${senderEmail}>`;
console.log("DEBUG sender:", JSON.stringify(sender));

// ---------------------------------------------------------------
// 2. Mail tool (Resend API, no SMTP, no nodemailer)
// ---------------------------------------------------------------

const sendEmailTool = new FunctionTool({
  name: 'sendEmail',

  description:
    'Sends an email to a recipient with a specified subject and body content.',

  parameters: z.object({
    recipientEmail: z.string().email().describe(
      'The recipient email address from the user instruction.'
    ),

    subject: z.string().describe(
      'A clear, professional subject line.'
    ),

    body: z.string().describe(
      'The complete plain-text body of the email.'
    ),
  }),

  execute: async ({ recipientEmail, subject, body }) => {
    try {

      // Check API configuration
      if (!process.env.RESEND_API_KEY) {
        throw new Error('RESEND_API_KEY is missing in environment variables.');
      }

      if (!recipientEmail || !subject || !body) {
        throw new Error('Recipient, subject and body are required.');
      }

      // Send email using Resend
      const { data, error } = await resend.emails.send({

        from: sender,

        to: [recipientEmail],

        subject: subject,

        text: body,

      });

      // Handle Resend API errors
      if (error) {
        console.error('Resend error:', error);

        return {
          status: 'error',
          message: `Failed to send email: ${error.message}`,
        };
      }

      // Successful API response
      return {
        status: 'success',

        message: `Email successfully submitted to Resend for ${recipientEmail}`,

        messageId: data?.id,

        recipientEmail,

        subject,
      };

    } catch (error) {

      console.error('Resend request failed:', error.message);

      return {
        status: 'error',
        message: `Failed to send email: ${error.message}`,
      };

    }
  },
});

// ---------------------------------------------------------------
// 3. AI Agent
// ---------------------------------------------------------------

export const agent = new LlmAgent({

  name: 'email_dispatch_agent',

  model: new Gemini({
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash',
    apiKey: process.env.GEMINI_API_KEY,
  }),

  instruction: `
    You are an intelligent email drafting and dispatch assistant.

    When a user gives you an instruction:

    1. Parse the request to identify the context, intent,
       and target recipient email address.

    2. If there is no recipient email address,
       do NOT call the tool; ask the user for it.

    3. Draft a complete, well-structured, professional
       email body based on the instructions.

       Do not invent facts the user did not mention.

    4. Determine a relevant, professional subject line.

    5. Call the 'sendEmail' tool exactly once with:
       - Recipient email address
       - Subject
       - Complete email body

    6. Summarize what action was taken once the tool finishes.

    7. Never claim the email was sent unless the tool
       returned status "success".

    8. If the tool returns an error, clearly explain
       that the email could not be sent.
  `,

  tools: [sendEmailTool],

});

// ---------------------------------------------------------------
// 4. Runner configuration
// ---------------------------------------------------------------

const APP_NAME = 'email_agent_app';

const USER_ID = 'demo_user';

const runner = new InMemoryRunner({
  agent,
  appName: APP_NAME,
});

// ---------------------------------------------------------------
// 5. Function used by index.js
// ---------------------------------------------------------------

export async function handleUserRequest(prompt) {

  if (!prompt || typeof prompt !== 'string') {
    throw new Error('Prompt parameter must be a non-empty string.');
  }

  const session = await runner.sessionService.createSession({
    appName: APP_NAME,
    userId: USER_ID,
  });

  let reply = '';

  let emailSent = false;

  let toolError = null;

  let email = null;

  // Process the user's request
  for await (const event of runner.runAsync({

    userId: USER_ID,

    sessionId: session.id,

    newMessage: {
      role: 'user',
      parts: [{ text: prompt }],
    },

  })) {

    // Handle model-level errors
    if (event.errorCode || event.errorMessage) {

      throw new Error(
        `Model error: ${event.errorCode ?? ''} ${event.errorMessage ?? ''}`.trim()
      );

    }

    for (const part of event.content?.parts ?? []) {

      // Capture generated email details
      const fc = part.functionCall;

      if (fc?.name === 'sendEmail') {

        email = {
          recipientEmail: fc.args?.recipientEmail ?? null,
          subject: fc.args?.subject ?? null,
          body: fc.args?.body ?? null,
        };

      }

      // Capture Resend tool response
      const fr = part.functionResponse;

      if (fr?.name === 'sendEmail') {

        if (fr.response?.status === 'success') {

          emailSent = true;

        } else {

          toolError =
            fr.response?.message ?? 'Unknown email sending error';

        }

      }

    }

    // Capture final agent response
    if (isFinalResponse(event)) {

      reply = stringifyContent(event).trim();

    }

  }

  return {

    reply,

    emailSent,

    toolError,

    email,

  };

}