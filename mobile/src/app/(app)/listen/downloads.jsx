import React from 'react';
import { Redirect } from 'expo-router';

/** Downloads moved to Account > Listening; old links still land there. */
export default function DownloadsRedirect() {
  return <Redirect href="/account/downloads" />;
}
