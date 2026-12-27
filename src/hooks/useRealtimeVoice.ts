import { useState, useRef, useCallback, useEffect } from 'react';
import { useRealtimeScribe } from './useRealtimeScribe';
import { getAccessToken } from '@/lib/accessToken';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// Web Speech API types
// Shipholm's own speech services, called from the page (see shipholm-transcribe, shipholm-voice)
const SHIPHOLM_TRANSCRIBE = 'https://api.shipholm.com/transcribe';
const SHIPHOLM_SPEAK = 'https://api.shipholm.com/speak';

interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

interface SpeechRecognitionResultList {
  length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition: new () => SpeechRecognition;
    webkitSpeechRecognition: new () => SpeechRecognition;
  }
}

/** Options for the useRealtimeVoice hook */
export interface UseRealtimeVoiceOptions {
  useRealtimeSTT?: boolean;
  useStreamingTTS?: boolean;
  useBrowserSTT?: boolean;
  useShipholmSTT?: boolean;
  useShipholmTTS?: boolean;
  useGoogleSTT?: boolean;
  useOpenAISTT?: boolean;
  useSTTFallback?: boolean;
  languageCode?: string;
  onRealtimeTranscript?: (text: string) => void;
}

export function useRealtimeVoice(options: UseRealtimeVoiceOptions = {}) {
  const {
    useRealtimeSTT = false,
    useStreamingTTS = false,
    useBrowserSTT = false,
    useShipholmSTT = false,
    useShipholmTTS = false,
    useGoogleSTT = false,
    useOpenAISTT = false,
    useSTTFallback = false,
    languageCode = 'sv-SE',
    onRealtimeTranscript 
  } = options;
  
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [isPreloaded, setIsPreloaded] = useState(false);
  const [realtimeTranscript, setRealtimeTranscript] = useState('');
  const [activeSTTProvider, setActiveSTTProvider] = useState<'shipholm' | 'google' | 'openai' | 'elevenlabs' | 'browser' | 'realtime' | null>(null);
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const preloadedStreamRef = useRef<MediaStream | null>(null);
  const preloadedAudioContextRef = useRef<AudioContext | null>(null);
  
  // Web Speech API refs
  const speechRecognitionRef = useRef<SpeechRecognition | null>(null);
  const browserTranscriptRef = useRef<string>('');
  const browserRecordingResolveRef = useRef<((text: string) => void) | null>(null);

  // Realtime scribe hook for WebSocket-based STT
  const realtimeScribe = useRealtimeScribe({
    onPartialTranscript: (text) => {
      setRealtimeTranscript(text);
      onRealtimeTranscript?.(text);
    },
    onFinalTranscript: (text) => {
      setRealtimeTranscript('');
      onRealtimeTranscript?.(text);
    },
    onError: (error) => {
      console.error('Realtime scribe error:', error);
    },
  });

  // Preload microphone access on first user interaction
  const preloadMicrophone = useCallback(async () => {
    if (isPreloaded || preloadedStreamRef.current) return;
    
    try {
      console.log('Preloading microphone...');
      
      // Pre-warm AudioContext
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
      await audioContext.resume();
      preloadedAudioContextRef.current = audioContext;
      
      // Pre-request microphone access
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 16000,
        } 
      });
      
      preloadedStreamRef.current = stream;
      setIsPreloaded(true);
      console.log('Microphone preloaded successfully');
    } catch (error) {
      console.log('Microphone preload failed (will request on first recording):', error);
    }
  }, [isPreloaded]);

  // Preload on first user interaction (touch/click anywhere)
  useEffect(() => {
    const handleFirstInteraction = () => {
      preloadMicrophone();
      // Remove listeners after first interaction
      document.removeEventListener('touchstart', handleFirstInteraction);
      document.removeEventListener('click', handleFirstInteraction);
    };

    document.addEventListener('touchstart', handleFirstInteraction, { passive: true });
    document.addEventListener('click', handleFirstInteraction, { passive: true });

    return () => {
      document.removeEventListener('touchstart', handleFirstInteraction);
      document.removeEventListener('click', handleFirstInteraction);
    };
  }, [preloadMicrophone]);

  // Cleanup preloaded resources on unmount
  useEffect(() => {
    return () => {
      if (preloadedStreamRef.current) {
        preloadedStreamRef.current.getTracks().forEach(track => track.stop());
        preloadedStreamRef.current = null;
      }
      if (preloadedAudioContextRef.current) {
        preloadedAudioContextRef.current.close();
        preloadedAudioContextRef.current = null;
      }
    };
  }, []);

  const startRecording = useCallback(async (): Promise<void> => {
    // Reset active provider
    setActiveSTTProvider(null);
    
    // Shipholm's speech to text: batch recording mode, sent from the page to Shipholm
    if (useShipholmSTT) {
      console.log('Starting Shipholm STT recording (batch mode)...');
      setActiveSTTProvider('shipholm');
    }

    // If using Google STT, use batch recording mode (similar to ElevenLabs)
    // but will send to Google Cloud endpoint
    else if (useGoogleSTT) {
      console.log('Starting Google STT recording (batch mode)...');
      setActiveSTTProvider('google');
      // Fall through to batch recording mode below
    }

    // If using OpenAI STT, also use batch recording mode (sends to OpenAI endpoint)
    else if (useOpenAISTT) {
      console.log('Starting OpenAI STT recording (batch mode)...');
      setActiveSTTProvider('openai');
      // Fall through to batch recording mode below
    }

    // If using browser STT (Web Speech API)
    else if (useBrowserSTT) {
      console.log('Starting browser STT recording (Web Speech API)...');
      setActiveSTTProvider('browser');
      
      const SpeechRecognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognitionClass) {
        console.error('Web Speech API not supported in this browser');
        throw new Error('Web Speech API not supported');
      }
      
      browserTranscriptRef.current = '';
      const recognition = new SpeechRecognitionClass();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = languageCode;
      
      recognition.onresult = (event: SpeechRecognitionEvent) => {
        let interimTranscript = '';
        let finalTranscript = '';
        
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result.isFinal) {
            finalTranscript += result[0].transcript;
          } else {
            interimTranscript += result[0].transcript;
          }
        }
        
        if (finalTranscript) {
          browserTranscriptRef.current += finalTranscript + ' ';
        }
        
        // Show interim results for real-time feedback
        const currentText = browserTranscriptRef.current + interimTranscript;
        setRealtimeTranscript(currentText);
        onRealtimeTranscript?.(currentText);
      };
      
      recognition.onerror = (event) => {
        console.error('Speech recognition error:', event);
      };
      
      recognition.onend = () => {
        console.log('Speech recognition ended');
        // Resolve the promise if we're waiting for results
        if (browserRecordingResolveRef.current) {
          browserRecordingResolveRef.current(browserTranscriptRef.current.trim());
          browserRecordingResolveRef.current = null;
        }
      };
      
      speechRecognitionRef.current = recognition;
      recognition.start();
      setIsRecording(true);
      return;
    }
    
    // If using realtime STT (ElevenLabs WebSocket), use WebSocket-based scribe
    if (useRealtimeSTT) {
      console.log('Starting realtime STT recording...');
      setActiveSTTProvider('realtime');
      setIsRecording(true);
      await realtimeScribe.connect();
      return;
    }
    
    // Batch mode (ElevenLabs) - original implementation
    if (!useGoogleSTT && !useOpenAISTT) {
      setActiveSTTProvider('elevenlabs');
    }
    try {
      console.log('Starting batch recording...');
      chunksRef.current = [];
      
      let stream: MediaStream;
      let audioContext: AudioContext;
      
      // Use preloaded stream if available, otherwise request new one
      if (preloadedStreamRef.current && preloadedStreamRef.current.active) {
        console.log('Using preloaded microphone stream');
        stream = preloadedStreamRef.current;
        preloadedStreamRef.current = null; // Clear so we request fresh next time
        
        // Use preloaded AudioContext or create new one
        if (preloadedAudioContextRef.current && preloadedAudioContextRef.current.state !== 'closed') {
          audioContext = preloadedAudioContextRef.current;
          preloadedAudioContextRef.current = null;
        } else {
          audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
          await audioContext.resume();
        }
      } else {
        console.log('Requesting new microphone stream');
        stream = await navigator.mediaDevices.getUserMedia({ 
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
            sampleRate: 16000,
          } 
        });
        
        audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
        await audioContext.resume();
      }
      
      streamRef.current = stream;
      audioContextRef.current = audioContext;
      
      // Verify audio track is active
      const audioTrack = stream.getAudioTracks()[0];
      console.log('Audio track:', audioTrack.label, 'enabled:', audioTrack.enabled, 'muted:', audioTrack.muted);
      
      // Setup audio level monitoring
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);
      analyserRef.current = analyser;
      
      // Real-time audio level monitoring with animation frame
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateAudioLevel = () => {
        if (analyserRef.current && streamRef.current) {
          analyserRef.current.getByteFrequencyData(dataArray);
          const average = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
          const normalizedLevel = Math.min(100, (average / 128) * 100);
          setAudioLevel(normalizedLevel);
          animationFrameRef.current = requestAnimationFrame(updateAudioLevel);
        }
      };
      animationFrameRef.current = requestAnimationFrame(updateAudioLevel);
      
      // Try different mime types for better compatibility
      const mimeTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      
      let selectedMimeType = '';
      for (const mimeType of mimeTypes) {
        if (MediaRecorder.isTypeSupported(mimeType)) {
          selectedMimeType = mimeType;
          break;
        }
      }
      
      if (!selectedMimeType) {
        throw new Error('No supported audio MIME type found');
      }
      
      console.log('Using MIME type:', selectedMimeType);
      
      const mediaRecorder = new MediaRecorder(stream, { 
        mimeType: selectedMimeType,
        audioBitsPerSecond: 128000,
      });
      mediaRecorderRef.current = mediaRecorder;
      
      // Store cleanup function
      (mediaRecorder as any)._cleanup = () => {
        if (animationFrameRef.current) {
          cancelAnimationFrame(animationFrameRef.current);
          animationFrameRef.current = null;
        }
        setAudioLevel(0);
        if (audioContextRef.current) {
          audioContextRef.current.close();
          audioContextRef.current = null;
        }
        analyserRef.current = null;
      };
      
      mediaRecorder.ondataavailable = (event) => {
        console.log('Data available:', event.data.size, 'bytes');
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };
      
      // Start recording - collect all data on stop (no timeslice)
      mediaRecorder.start();
      setIsRecording(true);
      console.log('Recording started');
      
      // Pre-request a new stream for next recording (in background)
      setTimeout(async () => {
        try {
          if (!preloadedStreamRef.current) {
            const nextStream = await navigator.mediaDevices.getUserMedia({ 
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
                channelCount: 1,
                sampleRate: 16000,
              } 
            });
            preloadedStreamRef.current = nextStream;
            
            const nextContext = new (window.AudioContext || (window as any).webkitAudioContext)();
            await nextContext.resume();
            preloadedAudioContextRef.current = nextContext;
            
            console.log('Next microphone stream preloaded');
          }
        } catch (e) {
          console.log('Failed to preload next stream:', e);
        }
      }, 100);
      
    } catch (error) {
      console.error('Error starting recording:', error);
      throw error;
    }
  }, [useShipholmSTT, useGoogleSTT, useOpenAISTT, useBrowserSTT, useRealtimeSTT, languageCode, realtimeScribe, onRealtimeTranscript]);

  const stopRecording = useCallback(async (): Promise<string> => {
    // If using browser STT (Web Speech API)
    if (useBrowserSTT && !useGoogleSTT) {
      console.log('Stopping browser STT recording...');
      setIsRecording(false);
      setRealtimeTranscript('');
      
      const recognition = speechRecognitionRef.current;
      if (recognition) {
        // Create a promise that will resolve with the transcript
        return new Promise((resolve) => {
          browserRecordingResolveRef.current = resolve;
          recognition.stop();
          
          // Fallback timeout in case onend doesn't fire
          setTimeout(() => {
            if (browserRecordingResolveRef.current) {
              browserRecordingResolveRef.current(browserTranscriptRef.current.trim());
              browserRecordingResolveRef.current = null;
            }
          }, 500);
        });
      }
      
      return browserTranscriptRef.current.trim();
    }
    
    // If using realtime STT (ElevenLabs), get transcript and disconnect
    if (useRealtimeSTT && !useGoogleSTT && !useBrowserSTT) {
      console.log('Stopping realtime STT recording...');
      realtimeScribe.commit(); // Commit any remaining audio
      
      // Give a small delay for final transcript
      await new Promise(resolve => setTimeout(resolve, 300));
      
      const transcript = realtimeScribe.getTranscript();
      realtimeScribe.disconnect();
      setIsRecording(false);
      
      console.log('Realtime transcript:', transcript);
      return transcript;
    }

    // Batch mode - original implementation
    return new Promise((resolve, reject) => {
      const mediaRecorder = mediaRecorderRef.current;
      
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        console.log('No active recording');
        setIsRecording(false);
        resolve('');
        return;
      }
      
      console.log('Stopping recording, state:', mediaRecorder.state);
      setIsTranscribing(true);
      
      mediaRecorder.onstop = async () => {
        try {
          console.log('MediaRecorder stopped, chunks:', chunksRef.current.length);
          
          // Stop all tracks
          if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop());
            streamRef.current = null;
          }
          
          // Cleanup audio context
          if ((mediaRecorder as any)._cleanup) {
            (mediaRecorder as any)._cleanup();
          }
          
          if (chunksRef.current.length === 0) {
            console.log('No audio chunks captured');
            setIsRecording(false);
            setIsTranscribing(false);
            resolve('');
            return;
          }
          
          const mimeType = mediaRecorder.mimeType;
          const audioBlob = new Blob(chunksRef.current, { type: mimeType });
          console.log('Audio blob created:', audioBlob.size, 'bytes, type:', audioBlob.type);
          
          // Determine file extension
          const extension = mimeType.includes('webm') ? 'webm' : 
                           mimeType.includes('mp4') ? 'mp4' : 
                           mimeType.includes('ogg') ? 'ogg' : 'webm';
          
          // Send to appropriate STT endpoint with optional fallback
          const formData = new FormData();
          formData.append('audio', audioBlob, `recording.${extension}`);
          
          // Helper function to try an STT endpoint
          const trySTT = async (endpoint: string, provider: string, addLanguage: boolean): Promise<string> => {
            console.log(`Trying ${provider} STT...`);
            const fd = new FormData();
            fd.append('audio', audioBlob, `recording.${extension}`);
            const toShipholm = endpoint === SHIPHOLM_TRANSCRIBE;
            if (addLanguage) {
              fd.append('language', toShipholm ? languageCode.slice(0, 2) : languageCode);
            }
            
            // Shipholm knows the app by the page's address: no key, and the user's token stays here
            const resp = await fetch(endpoint, {
              method: 'POST',
              headers: toShipholm ? {} : {
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${await getAccessToken()}`,
              },
              body: fd,
            });
            
            if (!resp.ok) {
              const errorData = await resp.json();
              throw new Error(`${provider} STT failed: ${errorData.error || 'Unknown error'}`);
            }
            
            const result = await resp.json();
            console.log(`${provider} STT result:`, result.text);
            return result.text || '';
          };
          
          // Build fallback chain based on enabled providers
          const providers: Array<{ endpoint: string; name: string; key: 'shipholm' | 'google' | 'openai' | 'elevenlabs'; addLanguage: boolean }> = [];

          if (useShipholmSTT) {
            providers.push({
              endpoint: SHIPHOLM_TRANSCRIBE,
              name: 'Shipholm',
              key: 'shipholm',
              addLanguage: true
            });
          }

          if (useGoogleSTT) {
            providers.push({
              endpoint: `${SUPABASE_URL}/functions/v1/google-stt`,
              name: 'Google',
              key: 'google',
              addLanguage: true
            });
          }

          if (useOpenAISTT) {
            providers.push({
              endpoint: `${SUPABASE_URL}/functions/v1/openai-stt`,
              name: 'OpenAI',
              key: 'openai',
              addLanguage: true
            });
          }

          // Always include ElevenLabs as fallback option
          providers.push({
            endpoint: `${SUPABASE_URL}/functions/v1/elevenlabs-stt`,
            name: 'ElevenLabs',
            key: 'elevenlabs',
            addLanguage: false
          });

          let transcriptionResult = '';
          let lastError: Error | null = null;
          let successfulProvider: 'shipholm' | 'google' | 'openai' | 'elevenlabs' | null = null;
          
          for (const provider of providers) {
            try {
              transcriptionResult = await trySTT(provider.endpoint, provider.name, provider.addLanguage);
              if (transcriptionResult) {
                successfulProvider = provider.key;
                setActiveSTTProvider(provider.key);
                break; // Success, exit loop
              }
            } catch (error) {
              console.warn(`${provider.name} STT failed:`, error);
              lastError = error as Error;
              
              // If fallback is disabled, throw immediately
              if (!useSTTFallback) {
                throw error;
              }
              
              // Otherwise continue to next provider
              console.log('Fallback enabled, trying next provider...');
            }
          }
          
          // If all providers failed
          if (!transcriptionResult && lastError) {
            throw lastError;
          }
          
          setIsRecording(false);
          setIsTranscribing(false);
          resolve(transcriptionResult);
        } catch (error) {
          console.error('Error processing audio:', error);
          setIsRecording(false);
          setIsTranscribing(false);
          reject(error);
        }
      };
      
      // Stop recording - this triggers ondataavailable with all data
      mediaRecorder.stop();
    });
  }, [useShipholmSTT, useGoogleSTT, useOpenAISTT, useBrowserSTT, useRealtimeSTT, useSTTFallback, languageCode, realtimeScribe]);

  const speak = useCallback(async (text: string): Promise<void> => {
    if (!text) return;
    
    // Check if we're on iOS/Safari - streaming doesn't work well there
    const isIOSDevice = /iPad|iPhone|iPod/.test(navigator.userAgent) || 
                        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isSafariBrowser = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
    const shouldUseStreaming = useStreamingTTS && !isIOSDevice && !isSafariBrowser;
    
    try {
      setIsSpeaking(true);
      
      // Stop any current playback
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }

      // Shipholm reads Swedish aloud itself (no key, nothing kept); other languages stay on ElevenLabs
      if (useShipholmTTS && languageCode.startsWith('sv')) {
        const response = await fetch(SHIPHOLM_SPEAK, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 3000), voice: 'nst' }),
        });
        if (!response.ok) throw new Error(`TTS failed with status ${response.status}`);
        const audioUrl = URL.createObjectURL(await response.blob());
        const audio = new Audio(audioUrl);
        audioRef.current = audio;
        const done = () => { setIsSpeaking(false); URL.revokeObjectURL(audioUrl); audioRef.current = null; };
        audio.onended = done;
        audio.onerror = done;
        await audio.play();
        return;
      }

      // Choose TTS endpoint based on flag and platform
      const endpoint = shouldUseStreaming ? 'elevenlabs-tts-stream' : 'elevenlabs-tts';
      console.log(`Speaking (${shouldUseStreaming ? 'streaming' : 'batch'}, iOS: ${isIOSDevice}, Safari: ${isSafariBrowser}):`, text.substring(0, 50) + '...');
      
      const response = await fetch(
        `${SUPABASE_URL}/functions/v1/${endpoint}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': SUPABASE_KEY,
            'Authorization': `Bearer ${await getAccessToken()}`,
          },
          body: JSON.stringify({ text }),
        }
      );
      
      if (!response.ok) {
        // Try to parse error, but response might be streaming
        let errorMessage = 'TTS failed';
        try {
          const errorData = await response.json();
          errorMessage = errorData.error || errorMessage;
        } catch {
          errorMessage = `TTS failed with status ${response.status}`;
        }
        throw new Error(errorMessage);
      }

      // Streaming mode: read chunks and start playback early (non-iOS only)
      if (shouldUseStreaming) {
        if (!response.body) {
          throw new Error('No response body');
        }

        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let totalSize = 0;
        let audioStarted = false;
        let audio: HTMLAudioElement | null = null;

        const startPlayback = async () => {
          if (audioStarted || chunks.length === 0) return;
          audioStarted = true;
          
          const combinedArray = new Uint8Array(totalSize);
          let offset = 0;
          for (const chunk of chunks) {
            combinedArray.set(chunk, offset);
            offset += chunk.length;
          }
          
          const audioBlob = new Blob([combinedArray], { type: 'audio/mpeg' });
          const audioUrl = URL.createObjectURL(audioBlob);
          
          audio = new Audio(audioUrl);
          audioRef.current = audio;
          
          audio.onended = () => {
            setIsSpeaking(false);
            URL.revokeObjectURL(audioUrl);
            audioRef.current = null;
          };
          
          audio.onerror = (e) => {
            console.error('Audio playback error:', e);
            setIsSpeaking(false);
            URL.revokeObjectURL(audioUrl);
            audioRef.current = null;
          };
          
          try {
            await audio.play();
            console.log('Audio playback started with', totalSize, 'bytes');
          } catch (playError) {
            console.error('Play error:', playError);
            setIsSpeaking(false);
          }
        };

        const MIN_BYTES_BEFORE_PLAY = 8192;
        
        while (true) {
          const { done, value } = await reader.read();
          
          if (done) {
            console.log('Stream complete, total bytes:', totalSize);
            if (!audioStarted) {
              await startPlayback();
            }
            break;
          }
          
          if (value) {
            chunks.push(value);
            totalSize += value.length;
            
            if (!audioStarted && totalSize >= MIN_BYTES_BEFORE_PLAY) {
              console.log('Starting early playback at', totalSize, 'bytes');
              await startPlayback();
            }
          }
        }
      } else {
        // Batch mode: wait for full response (required for iOS/Safari)
        const audioBlob = await response.blob();
        const audioUrl = URL.createObjectURL(audioBlob);
        
        const audio = new Audio(audioUrl);
        audioRef.current = audio;
        
        // iOS requires user interaction to play audio - preload first
        audio.preload = 'auto';
        
        audio.onended = () => {
          setIsSpeaking(false);
          URL.revokeObjectURL(audioUrl);
          audioRef.current = null;
        };
        
        audio.onerror = (e) => {
          console.error('Audio playback error:', e);
          setIsSpeaking(false);
          URL.revokeObjectURL(audioUrl);
          audioRef.current = null;
        };
        
        // Wait for audio to be ready before playing (important for iOS)
        audio.oncanplaythrough = async () => {
          try {
            await audio.play();
            console.log('Audio playback started (batch mode)');
          } catch (playError) {
            console.error('Play error:', playError);
            setIsSpeaking(false);
          }
        };
        
        audio.load();
      }
      
    } catch (error) {
      console.error('TTS error:', error);
      setIsSpeaking(false);
      throw error;
    }
  }, [useStreamingTTS, useShipholmTTS, languageCode]);

  const stopSpeaking = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
      setIsSpeaking(false);
    }
  }, []);

  // Combine audio level from either realtime or batch mode
  const effectiveAudioLevel = useRealtimeSTT && realtimeScribe.isConnected 
    ? realtimeScribe.audioLevel 
    : audioLevel;

  return {
    isRecording: useRealtimeSTT ? realtimeScribe.isConnected : isRecording,
    isTranscribing,
    isSpeaking,
    audioLevel: effectiveAudioLevel,
    isConnected: true,
    isPreloaded,
    partialTranscript: useRealtimeSTT ? realtimeScribe.partialTranscript : '',
    realtimeTranscript,
    activeSTTProvider,
    preloadMicrophone,
    startRecording,
    stopRecording,
    speak,
    stopSpeaking,
  };
}
