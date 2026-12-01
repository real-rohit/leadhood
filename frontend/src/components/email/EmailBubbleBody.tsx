'use client';

import { useState } from 'react';
import { Anchor, Box, Modal, Stack, Text } from '@mantine/core';
import { IconMail } from '@tabler/icons-react';
import { MessageRenderer } from '@/components/chat/MessageRenderer';
import {
  EmailAttachments,
  EmailHtmlFrame,
  formatAddress,
  type EmailAttachment,
} from './EmailParts';

type EmailMeta = {
  subject?: string;
  from?: { address?: string; name?: string | null };
  to?: Array<{ address?: string; name?: string | null }>;
  cc?: Array<{ address?: string; name?: string | null }>;
  mailbox?: string;
  text?: string;
  html?: string | null;
  attachments?: EmailAttachment[];
  spamScore?: number | null;
};

/** An email inside an inbox chat: subject, the new text (quotes stripped), attachments, full mail on click. */
export function EmailBubbleBody({
  content,
  email,
  isCustomer,
}: {
  content: string;
  email: EmailMeta;
  isCustomer: boolean;
}) {
  const [open, setOpen] = useState(false);
  const subject = email.subject || '(no subject)';
  // New-thread mails start with the subject line; it's shown as the header instead.
  const body = content.startsWith(`${subject}\n\n`)
    ? content.slice(subject.length + 2)
    : content;
  return (
    <Box>
      <Text
        size="xs"
        fw={700}
        mb={4}
        style={{ display: 'flex', alignItems: 'center', gap: 4 }}
      >
        <IconMail size={13} /> {subject}
      </Text>
      <MessageRenderer content={body} isCustomer={isCustomer} />
      <EmailAttachments attachments={email.attachments} />
      {(email.html || email.text) && (
        <Anchor
          component="button"
          type="button"
          size="xs"
          mt={4}
          onClick={() => setOpen(true)}
        >
          View full email
        </Anchor>
      )}
      <Modal
        opened={open}
        onClose={() => setOpen(false)}
        title={subject}
        size="xl"
      >
        <Stack gap={4} mb="sm">
          <Text size="sm">
            <b>From:</b> {formatAddress(email.from)}
          </Text>
          {!!email.to?.length && (
            <Text size="sm">
              <b>To:</b> {email.to.map(formatAddress).join(', ')}
            </Text>
          )}
          {!!email.cc?.length && (
            <Text size="sm">
              <b>Cc:</b> {email.cc.map(formatAddress).join(', ')}
            </Text>
          )}
        </Stack>
        <EmailHtmlFrame
          html={email.html}
          text={email.text || content}
          attachments={email.attachments}
          minHeight={420}
        />
        <EmailAttachments attachments={email.attachments} />
      </Modal>
    </Box>
  );
}
