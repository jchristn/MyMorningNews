import React from 'react';
import { Redirect } from 'expo-router';

/** The Listen tab was merged into Today: old links to /listen open Today, where every briefing plays in place. */
export default function ListenRedirect() {
  return <Redirect href="/today" />;
}
