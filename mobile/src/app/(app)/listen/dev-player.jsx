import React from 'react';
import { Redirect } from 'expo-router';

/** The developer player moved to Account > Listening (development builds only); old links still land there. */
export default function DevPlayerRedirect() {
  return <Redirect href="/account/developer" />;
}
