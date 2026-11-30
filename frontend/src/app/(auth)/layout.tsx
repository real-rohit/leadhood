'use client';

import { Center, Container } from '@mantine/core';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <Center 
      style={{ 
        width: '100vw', 
        minHeight: '100vh', 
        padding: '16px' 
      }}
    >
      <Container size="xs" style={{ width: '100%', animation: 'fadeIn 0.5s ease-out' }}>
        {children}
      </Container>
    </Center>
  );
}
