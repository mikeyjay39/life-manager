import { Stack } from 'expo-router';
import React from 'react';

export default function TabLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="documents" />
      <Stack.Screen name="health" />
      <Stack.Screen name="car" />
      <Stack.Screen name="alerts" />
    </Stack>
  );
}
