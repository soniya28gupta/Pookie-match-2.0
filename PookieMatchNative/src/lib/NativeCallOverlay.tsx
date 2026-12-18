import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { mediaDevices, RTCIceCandidate, RTCPeerConnection, RTCSessionDescription, RTCView } from 'react-native-webrtc';

type CallMode = 'audio' | 'video';
type IncomingCall = { fromUserId: string; fromName: string; mode: CallMode; offer: { type?: string | null; sdp?: string } };
type ActiveCall = { partnerId: string; partnerName: string; mode: CallMode; status: string; muted: boolean; cameraOff: boolean };
export type NativeCallStarter = (target: { id: string; name: string }, mode: CallMode) => void;
type Props = { event: { event: string; payload: any } | null; sendWsEvent: (event: string, payload: Record<string, unknown>) => boolean; starterRef: React.MutableRefObject<NativeCallStarter | null> };

const pink = '#ec4899';

async function requestMediaPermissions(mode: CallMode) {
  if (Platform.OS !== 'android') return true;
  const permissions = mode === 'video'
    ? [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, PermissionsAndroid.PERMISSIONS.CAMERA]
    : [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
  const result = await PermissionsAndroid.requestMultiple(permissions);
  return permissions.every(permission => result[permission] === PermissionsAndroid.RESULTS.GRANTED);
}

/** Native WebRTC call surface for the website's authenticated signaling relay. */
export function NativeCallOverlay({ event, sendWsEvent, starterRef }: Props) {
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const [call, setCall] = useState<ActiveCall | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const peer = useRef<RTCPeerConnection | null>(null);
  const localStream = useRef<any>(null);
  const queuedCandidates = useRef<RTCIceCandidate[]>([]);
  const callRef = useRef<ActiveCall | null>(null);
  const incomingRef = useRef<IncomingCall | null>(null);
  callRef.current = call;

  const cleanup = useCallback(() => {
    peer.current?.close();
    peer.current = null;
    localStream.current?.getTracks().forEach((track: any) => track.stop());
    localStream.current = null;
    queuedCandidates.current = [];
    incomingRef.current = null;
    setLocalUrl(null);
    setRemoteUrl(null);
    setCall(null);
    setIncoming(null);
    setBusy(false);
  }, []);

  useEffect(() => () => {
    peer.current?.close();
    localStream.current?.getTracks().forEach((track: any) => track.stop());
  }, []);

  const preparePeer = useCallback(async (partnerId: string, mode: CallMode) => {
    const allowed = await requestMediaPermissions(mode);
    if (!allowed) throw new Error(mode === 'video' ? 'Allow camera and microphone access to place a video call.' : 'Allow microphone access to place an audio call.');
    const stream = await mediaDevices.getUserMedia({ audio: true, video: mode === 'video' });
    localStream.current = stream;
    setLocalUrl(stream.toURL());

    const connection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    stream.getTracks().forEach((track: any) => connection.addTrack(track, stream));
    const pc = connection as any;
    pc.addEventListener('icecandidate', (e: any) => {
      if (e.candidate) {
        const sent = sendWsEvent('call:ice', { targetUserId: partnerId, candidate: e.candidate.toJSON?.() || e.candidate });
        if (!sent) setError('The secure signaling connection is unavailable. Reconnect before calling.');
      }
    });
    pc.addEventListener('track', (e: any) => {
      const streamWithTrack = e.streams?.[0];
      if (streamWithTrack) setRemoteUrl(streamWithTrack.toURL());
    });
    pc.addEventListener('connectionstatechange', () => {
      if (connection.connectionState === 'connected') setCall(current => current ? { ...current, status: 'Connected' } : current);
      if (connection.connectionState === 'failed' || connection.connectionState === 'disconnected') setCall(current => current ? { ...current, status: 'Connection interrupted' } : current);
    });
    peer.current = connection;
    return connection;
  }, [sendWsEvent]);

  useEffect(() => {
    if (!event) return;
    const payload = event.payload || {};
    if ((event.event === 'call:end' || event.event === 'call:decline') && incomingRef.current?.fromUserId === payload.fromUserId && !callRef.current) {
      incomingRef.current = null;
      setIncoming(null);
      setError(event.event === 'call:decline' ? 'The call was declined.' : 'Call ended.');
      return;
    }
    if (event.event === 'call:offer' && typeof payload.fromUserId === 'string' && payload.offer) {
      if (callRef.current) {
        sendWsEvent('call:decline', { targetUserId: payload.fromUserId });
      } else {
        queuedCandidates.current = [];
        const request = { fromUserId: payload.fromUserId, fromName: String(payload.fromName || 'Match'), mode: payload.mode === 'video' ? 'video' as const : 'audio' as const, offer: payload.offer };
        incomingRef.current = request;
        setIncoming(request);
        setError('');
      }
      return;
    }
    if (event.event === 'call:ice' && incomingRef.current && payload.fromUserId === incomingRef.current.fromUserId && !callRef.current && payload.candidate) {
      queuedCandidates.current.push(new RTCIceCandidate(payload.candidate));
      return;
    }
    const active = callRef.current;
    if (!active || payload.fromUserId !== active.partnerId) return;
    if (event.event === 'call:answer' && payload.answer && peer.current) {
      void peer.current.setRemoteDescription(new RTCSessionDescription(payload.answer)).then(async () => {
        for (const candidate of queuedCandidates.current.splice(0)) await peer.current?.addIceCandidate(candidate);
        setCall(current => current ? { ...current, status: 'Connecting…' } : current);
      }).catch(() => setError('Could not apply the call answer.'));
    } else if (event.event === 'call:ice' && payload.candidate && peer.current) {
      const candidate = new RTCIceCandidate(payload.candidate);
      if (!peer.current.remoteDescription) queuedCandidates.current.push(candidate);
      else void peer.current.addIceCandidate(candidate).catch(() => setError('Could not connect the call media.'));
    } else if (event.event === 'call:end' || event.event === 'call:decline') {
      cleanup();
      setIncoming(null);
      setError(event.event === 'call:decline' ? 'The call was declined.' : 'Call ended.');
    }
  }, [event, sendWsEvent, cleanup]);

  const start = useCallback(async (target: { id: string; name: string }, mode: CallMode) => {
    if (busy || callRef.current) return;
    setBusy(true); setError('');
    setCall({ partnerId: target.id, partnerName: target.name, mode, status: 'Calling…', muted: false, cameraOff: mode !== 'video' });
    try {
      const connection = await preparePeer(target.id, mode);
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      if (!sendWsEvent('call:offer', { targetUserId: target.id, mode, offer })) throw new Error('Signaling is not connected. Please try again.');
      setCall(current => current ? { ...current, status: 'Ringing…' } : current);
    } catch (e: any) {
      cleanup();
      setError(e?.message || 'Could not start the call.');
    } finally { setBusy(false); }
  }, [busy, preparePeer, sendWsEvent, cleanup]);

  useEffect(() => {
    starterRef.current = (target, mode) => { void start(target, mode); };
    return () => { starterRef.current = null; };
  }, [start, starterRef]);

  const accept = useCallback(async () => {
    const request = incomingRef.current || incoming;
    if (!request || busy) return;
    setBusy(true); setError('');
    setCall({ partnerId: request.fromUserId, partnerName: request.fromName, mode: request.mode, status: 'Connecting…', muted: false, cameraOff: request.mode !== 'video' });
    try {
      const connection = await preparePeer(request.fromUserId, request.mode);
      await connection.setRemoteDescription(new RTCSessionDescription({ type: request.offer.type ?? 'offer', sdp: request.offer.sdp ?? '' }));
      for (const candidate of queuedCandidates.current.splice(0)) await connection.addIceCandidate(candidate);
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      if (!sendWsEvent('call:answer', { targetUserId: request.fromUserId, answer })) throw new Error('Signaling is not connected. Please try again.');
      incomingRef.current = null;
      setIncoming(null);
    } catch (e: any) {
      cleanup();
      incomingRef.current = null;
      setIncoming(null);
      setError(e?.message || 'Could not accept the call.');
    } finally { setBusy(false); }
  }, [incoming, busy, preparePeer, sendWsEvent, cleanup]);

  const decline = () => {
    if (incoming) sendWsEvent('call:decline', { targetUserId: incoming.fromUserId });
    incomingRef.current = null;
    setIncoming(null);
  };
  const end = () => {
    if (call) sendWsEvent('call:end', { targetUserId: call.partnerId });
    cleanup();
  };
  const toggleMute = () => {
    if (!call) return;
    const muted = !call.muted;
    localStream.current?.getAudioTracks().forEach((track: any) => { track.enabled = !muted; });
    setCall({ ...call, muted });
  };
  const toggleCamera = () => {
    if (!call || call.mode !== 'video') return;
    const cameraOff = !call.cameraOff;
    localStream.current?.getVideoTracks().forEach((track: any) => { track.enabled = !cameraOff; });
    setCall({ ...call, cameraOff });
  };

  return <>
    {!!error && !incoming && !call && <Text accessibilityRole="alert" style={s.notice}>{error}</Text>}
    <Modal visible={Boolean(incoming || call)} animationType="fade" onRequestClose={call ? end : decline}>
      <View style={s.screen}>
        {call?.mode === 'video' && remoteUrl ? <RTCView streamURL={remoteUrl} style={s.remote} objectFit="cover"/> : null}
        {call?.mode === 'video' && localUrl ? <RTCView streamURL={localUrl} style={s.local} objectFit="cover" mirror/> : null}
        <View style={s.panel}>
          <Text style={s.heart}>💗</Text>
          <Text style={s.name}>{call?.partnerName || incoming?.fromName}</Text>
          <Text style={s.status}>{incoming ? `Incoming ${incoming.mode} call` : call?.status}</Text>
          {call?.mode === 'audio' && <Text style={s.audio}>Audio call</Text>}
          {!!error && <Text style={s.error}>{error}</Text>}
          {busy && <ActivityIndicator color={pink} style={{ marginTop: 18 }} />}
          <View style={s.actions}>
            {incoming && !call ? <>
              <Pressable disabled={busy} style={[s.button, s.accept]} onPress={() => void accept()}><Text style={s.buttonText}>Accept</Text></Pressable>
              <Pressable style={[s.button, s.decline]} onPress={decline}><Text style={s.buttonText}>Decline</Text></Pressable>
            </> : call ? <>
              <Pressable style={s.button} onPress={toggleMute}><Text style={s.buttonText}>{call.muted ? 'Unmute' : 'Mute'}</Text></Pressable>
              {call.mode === 'video' && <Pressable style={s.button} onPress={toggleCamera}><Text style={s.buttonText}>{call.cameraOff ? 'Camera on' : 'Camera off'}</Text></Pressable>}
              <Pressable style={[s.button, s.decline]} onPress={end}><Text style={s.buttonText}>End call</Text></Pressable>
            </> : null}
          </View>
        </View>
      </View>
    </Modal>
  </>;
}

const s = StyleSheet.create({ screen:{flex:1,backgroundColor:'#211536',alignItems:'center',justifyContent:'center'},remote:{...StyleSheet.absoluteFillObject},local:{position:'absolute',right:18,top:54,width:112,height:164,borderRadius:18,zIndex:2},panel:{alignItems:'center',padding:26,zIndex:1},heart:{fontSize:48,marginBottom:20},name:{fontSize:26,fontWeight:'800',color:'#fff'},status:{fontSize:16,color:'#eadcf4',marginTop:8},audio:{color:'#c7b5d8',marginTop:24},actions:{flexDirection:'row',flexWrap:'wrap',justifyContent:'center',gap:12,marginTop:34},button:{backgroundColor:'#754c88',borderRadius:24,paddingHorizontal:20,paddingVertical:14},accept:{backgroundColor:'#16a36a'},decline:{backgroundColor:'#df365f'},buttonText:{color:'#fff',fontWeight:'800'},error:{color:'#fecaca',textAlign:'center',marginTop:12},notice:{color:'#b42318',fontSize:12,marginTop:6}});
