import '../src/lib/hermesPolyfills';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { View } from 'react-native';

export default function RootLayout() {
  return <><StatusBar style="auto"/><Stack screenOptions={{headerShown:false}} /></>;
}
