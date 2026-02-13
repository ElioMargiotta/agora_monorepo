'use client';

import { useState, useEffect, useCallback, useMemo, use } from 'react';
import { useRouter } from 'next/navigation';
import { useAccount, useReadContract, useWriteContract, useWaitForTransactionReceipt } from 'wagmi';
import { ethers } from 'ethers';
import Image from 'next/image';
import ReactMarkdown from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import remarkGfm from 'remark-gfm';
import { initializeFheInstance, createEncryptedInput } from '@/lib/fhevm';
import { useProposalByAddress } from '@/hooks/useSubgraph';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConnectWallet } from '@/components/wallet/ConnectWallet';
import PrivateProposalABI from '@/abis/PrivateProposal.json';
import MockUSDCABI from '@/abis/MockUSDC.json';
import { ArrowLeft, Loader2, TrendingUp, Trophy, DollarSign, Users, CheckCircle } from 'lucide-react';
import { SepoliaNetworkGuard } from '@/components/ui/SepoliaNetworkGuard';

const MOCK_USDC_ADDRESS = process.env.NEXT_PUBLIC_MOCK_USDC_ADDRESS;

// Helper function to format time
const formatTime = (seconds) => {
  if (seconds <= 0) return '00:00';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  
  if (days > 0) {
    return `${days} day${days > 1 ? 's' : ''} ${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  } else if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  } else {
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
};

// Reusable markdown component with consistent styling
const MarkdownContent = ({ content }) => (
  <div className="prose prose-sm max-w-none">
    <ReactMarkdown
      rehypePlugins={[rehypeRaw]}
      remarkPlugins={[remarkGfm]}
      components={{
        h1: ({node, ...props}) => <h1 className="text-3xl font-bold mb-4 mt-6" {...props} />,
        h2: ({node, ...props}) => <h2 className="text-2xl font-bold mb-3 mt-5" {...props} />,
        h3: ({node, ...props}) => <h3 className="text-xl font-semibold mb-2 mt-4" {...props} />,
        h4: ({node, ...props}) => <h4 className="text-lg font-semibold mb-2 mt-3" {...props} />,
        p: ({node, ...props}) => <p className="mb-3 leading-relaxed" {...props} />,
        a: ({node, ...props}) => <a className="text-[#4D89B0] underline hover:text-[#4D89B0]/80" target="_blank" rel="noopener noreferrer" {...props} />,
        ul: ({node, ...props}) => <ul className="list-disc list-inside mb-3 space-y-1" {...props} />,
        ol: ({node, ...props}) => <ol className="list-decimal list-inside mb-3 space-y-1" {...props} />,
        li: ({node, ...props}) => <li className="ml-4" {...props} />,
        blockquote: ({node, ...props}) => <blockquote className="border-l-4 border-[#4D89B0] pl-4 italic my-4" {...props} />,
        code: ({node, inline, ...props}) => 
          inline 
            ? <code className="bg-gray-100 px-1 py-0.5 rounded text-sm font-mono" {...props} />
            : <code className="block bg-gray-100 p-3 rounded text-sm font-mono overflow-x-auto my-3" {...props} />,
        img: ({node, src, alt, ...props}) => {
          if (!src) return null;
          
          let imageUrl = src;
          if (src.startsWith('ipfs://')) {
            imageUrl = `https://sapphire-impressive-salamander-839.mypinata.cloud/ipfs/${src.replace('ipfs://', '')}`;
          } else if (src.startsWith('data:')) {
            return (
              <span className="inline-block my-2 max-w-md">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img 
                  src={src} 
                  alt={alt || 'Uploaded image'} 
                  className="max-w-full h-auto rounded shadow-sm border border-gray-200" 
                  onError={(e) => {
                    console.error('Image load error:', src?.substring(0, 50));
                    e.target.style.display = 'none';
                  }}
                />
              </span>
            );
          }
          
          return (
            <span className="inline-block my-2 max-w-md">
              <Image 
                src={imageUrl} 
                alt={alt || 'Image'} 
                width={400} 
                height={300} 
                className="rounded w-full h-auto shadow-sm border border-gray-200" 
                unoptimized 
                onError={(e) => {
                  console.error('Image load error:', imageUrl);
                }}
              />
            </span>
          );
        },
        table: ({node, ...props}) => <table className="border-collapse border border-gray-300 my-4" {...props} />,
        th: ({node, ...props}) => <th className="border border-gray-300 px-4 py-2 bg-gray-100" {...props} />,
        td: ({node, ...props}) => <td className="border border-gray-300 px-4 py-2" {...props} />,
      }}
    >
      {content}
    </ReactMarkdown>
  </div>
);

export default function PredictionBetPage({ params }) {
  const unwrappedParams = use(params);
  const { proposal_address } = unwrappedParams;
  const router = useRouter();
  const { address, isConnected } = useAccount();
  
  const [fheInstance, setFheInstance] = useState(null);
  const [selectedChoiceIndex, setSelectedChoiceIndex] = useState(null);
  const [stakeAmount, setStakeAmount] = useState('');
  const [currentTime, setCurrentTime] = useState(Math.floor(Date.now() / 1000));
  const [descriptionText, setDescriptionText] = useState('');
  const [descriptionLoading, setDescriptionLoading] = useState(false);
  const [betMessage, setBetMessage] = useState('');
  const [betMessageType, setBetMessageType] = useState('');

  // Update current time every second
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Initialize FHE
  useEffect(() => {
    const initFhe = async () => {
      try {
        const instance = await initializeFheInstance();
        setFheInstance(instance);
      } catch (error) {
        console.error('Failed to initialize FHE:', error);
      }
    };
    initFhe();
  }, []);

  // Fetch description from IPFS
  const fetchDescriptionFromIPFS = useCallback(async (ipfsUri) => {
    if (!ipfsUri) return;
    
    setDescriptionLoading(true);
    try {
      const hash = ipfsUri.replace('ipfs://', '');
      const gatewayUrl = `https://sapphire-impressive-salamander-839.mypinata.cloud/ipfs/${hash}`;
      const response = await fetch(gatewayUrl);
      if (response.ok) {
        const text = await response.text();
        try {
          const json = JSON.parse(text);
          if (json.description) {
            setDescriptionText(json.description);
          } else {
            setDescriptionText(text);
          }
        } catch (parseError) {
          setDescriptionText(text);
        }
      } else {
        throw new Error(`Gateway response not ok: ${response.status}`);
      }
    } catch (error) {
      console.error('Error fetching IPFS description:', error);
      setDescriptionText('Failed to load description from IPFS.');
    } finally {
      setDescriptionLoading(false);
    }
  }, []);

  // Fetch proposal data from subgraph
  const { data: proposalData, isLoading, error } = useProposalByAddress(proposal_address);
  const proposal = proposalData?.proposalCreateds?.[0];

  // Fetch description when proposal loads
  useEffect(() => {
    if (proposal?.p_bodyURI) {
      fetchDescriptionFromIPFS(proposal.p_bodyURI);
    }
  }, [proposal?.p_bodyURI, fetchDescriptionFromIPFS]);

  // Get prediction market info
  const { data: marketInfo } = useReadContract({
    address: proposal_address,
    abi: PrivateProposalABI.abi,
    functionName: 'getPredictionMarketInfo',
    query: {
      enabled: !!proposal_address,
      refetchInterval: 5000,
    },
  });

  // Get user's prediction info
  const { data: userPredictionInfo } = useReadContract({
    address: proposal_address,
    abi: PrivateProposalABI.abi,
    functionName: 'getUserPredictionInfo',
    args: [address],
    query: {
      enabled: !!proposal_address && !!address,
      refetchInterval: 5000,
    },
  });

  // Get user's USDC balance
  const { data: usdcBalance } = useReadContract({
    address: MOCK_USDC_ADDRESS,
    abi: MockUSDCABI.abi,
    functionName: 'balanceOf',
    args: [address],
    query: {
      enabled: !!address,
      refetchInterval: 5000,
    },
  });

  // Get USDC allowance
  const { data: usdcAllowance } = useReadContract({
    address: MOCK_USDC_ADDRESS,
    abi: MockUSDCABI.abi,
    functionName: 'allowance',
    args: [address, proposal_address],
    query: {
      enabled: !!address && !!proposal_address,
      refetchInterval: 5000,
    },
  });

  // Contract write hooks
  const { writeContract, data: txHash, isPending: isTxPending } = useWriteContract();
  const { isLoading: isConfirming, isSuccess: txSuccess } = useWaitForTransactionReceipt({
    hash: txHash,
  });

  // Handle successful transaction
  useEffect(() => {
    if (txSuccess) {
      setBetMessage('Transaction successful!');
      setBetMessageType('success');
      setSelectedChoiceIndex(null);
      setStakeAmount('');
      setTimeout(() => {
        setBetMessage('');
        setBetMessageType('');
      }, 5000);
    }
  }, [txSuccess]);

  // Time calculations
  const pStart = proposal?.p_start ? Number(proposal.p_start) : 0;
  const pEnd = proposal?.p_end ? Number(proposal.p_end) : 0;
  const isBeforeStart = currentTime < pStart;
  const isDuring = currentTime >= pStart && currentTime < pEnd;
  const isAfter = currentTime >= pEnd;
  const status = isBeforeStart ? 'Upcoming' : isDuring ? 'Active' : 'Ended';
  
  const timeUntilStart = isBeforeStart ? formatTime(pStart - currentTime) : null;
  const timeUntilEnd = isDuring ? formatTime(pEnd - currentTime) : null;

  // Get choices including abstain if enabled
  const getProposalChoices = (proposal) => {
    if (!proposal) return [];
    const choices = [...proposal.p_choices];
    if (proposal.p_includeAbstain) {
      choices.push('Abstain');
    }
    return choices;
  };

  const choices = getProposalChoices(proposal);

  // Format amounts
  const formatAmount = (amount, decimals = 6) => {
    if (amount === undefined || amount === null) return '0';
    // Handle boolean or other non-numeric types
    if (typeof amount === 'boolean') return '0';
    try {
      return ethers.formatUnits(amount, decimals);
    } catch (error) {
      console.error('Error formatting amount:', error, amount);
      return '0';
    }
  };

  // Check if approval is needed
  const needsApproval = () => {
    if (!stakeAmount || !usdcAllowance) return true;
    const amount = ethers.parseUnits(stakeAmount, 6);
    return BigInt(usdcAllowance) < BigInt(amount);
  };

  // Handle approve
  const handleApprove = async () => {
    if (!stakeAmount) return;
    
    try {
      const amount = ethers.parseUnits(stakeAmount, 6);
      
      writeContract({
        address: MOCK_USDC_ADDRESS,
        abi: MockUSDCABI.abi,
        functionName: 'approve',
        args: [proposal_address, amount],
      });
    } catch (error) {
      console.error('Approve error:', error);
      setBetMessage('Failed to approve USDC');
      setBetMessageType('error');
    }
  };

  // Handle make prediction
  const handleMakePrediction = async () => {
    if (selectedChoiceIndex === null || !stakeAmount || !fheInstance) return;
    
    try {
      const choice = selectedChoiceIndex;
      if (choice < 0 || choice > 255) {
        setBetMessage('Choice index out of range');
        setBetMessageType('error');
        return;
      }

      const amount = ethers.parseUnits(stakeAmount, 6);

      // Create encrypted input for the choice
      const encryptedInput = await createEncryptedInput(
        proposal_address,
        address,
        fheInstance
      );
      encryptedInput.add8(choice);
      const { handles, inputProof } = encryptedInput.encrypt();

      writeContract({
        address: proposal_address,
        abi: PrivateProposalABI.abi,
        functionName: 'makePrediction',
        args: [handles[0], inputProof, amount],
      });
    } catch (error) {
      console.error('Make prediction error:', error);
      setBetMessage('Failed to make prediction');
      setBetMessageType('error');
    }
  };

  // Handle cancel prediction
  const handleCancelPrediction = async () => {
    try {
      writeContract({
        address: proposal_address,
        abi: PrivateProposalABI.abi,
        functionName: 'cancelPrediction',
      });
    } catch (error) {
      console.error('Cancel prediction error:', error);
      setBetMessage('Failed to cancel prediction');
      setBetMessageType('error');
    }
  };

  // Handle claim winnings
  const handleClaimWinnings = async () => {
    try {
      writeContract({
        address: proposal_address,
        abi: PrivateProposalABI.abi,
        functionName: 'claimWinnings',
      });
    } catch (error) {
      console.error('Claim winnings error:', error);
      setBetMessage('Failed to claim winnings');
      setBetMessageType('error');
    }
  };

  if (isLoading) {
    return (
      <SepoliaNetworkGuard>
        <div className="container mx-auto py-8 px-4">
          <div className="flex items-center justify-center min-h-[60vh]">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
        </div>
      </SepoliaNetworkGuard>
    );
  }

  if (!proposal) {
    return (
      <SepoliaNetworkGuard>
        <div className="container mx-auto py-8 px-4">
          <Alert>
            <AlertDescription>Proposal not found</AlertDescription>
          </Alert>
        </div>
      </SepoliaNetworkGuard>
    );
  }

  return (
    <SepoliaNetworkGuard>
      <div className="container mx-auto py-8 px-4 max-w-6xl">
        {/* Back button */}
        <Button
          variant="ghost"
          onClick={() => router.back()}
          className="mb-6"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Prediction Markets
        </Button>

        {/* Status Badge */}
        <div className="mb-6 flex items-center gap-3">
          <Badge 
            className={
              status === 'Active' 
                ? 'bg-green-100 text-green-800' 
                : status === 'Upcoming'
                ? 'bg-blue-100 text-blue-800'
                : 'bg-gray-100 text-gray-800'
            }
          >
            {status}
          </Badge>
          {timeUntilStart && (
            <span className="text-sm text-muted-foreground">
              Starts in: {timeUntilStart}
            </span>
          )}
          {timeUntilEnd && (
            <span className="text-sm text-muted-foreground">
              Ends in: {timeUntilEnd}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Column - Proposal Details */}
          <div className="lg:col-span-2 space-y-6">
            <Card className="bg-white/80 border-[#E8DCC4]/30">
              <CardHeader>
                <CardTitle className="text-3xl">{proposal.p_title}</CardTitle>
                <CardDescription>
                  {new Date(pStart * 1000).toLocaleDateString()} - {new Date(pEnd * 1000).toLocaleDateString()}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {/* Description */}
                <div className="mb-6">
                  <h3 className="text-lg font-semibold mb-2 text-black">Description</h3>
                  <div className="p-4 bg-[#E8DCC4]/20 rounded-lg border-l-4 border-[#4D89B0]">
                    {descriptionLoading ? (
                      <p className="text-black">Loading description...</p>
                    ) : descriptionText ? (
                      <div>
                        <div className="text-black">
                          <MarkdownContent content={descriptionText} />
                        </div>
                        <a 
                          href={`https://sapphire-impressive-salamander-839.mypinata.cloud/ipfs/${proposal.p_bodyURI.replace('ipfs://', '')}`} 
                          target="_blank" 
                          rel="noopener noreferrer" 
                          className="text-[#4D89B0] underline text-sm cursor-pointer"
                        >
                          View on IPFS
                        </a>
                      </div>
                    ) : (
                      <p className="text-black italic">No description provided</p>
                    )}
                  </div>
                </div>

                {/* Market Stats */}
                {marketInfo && (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-4 bg-[#E8DCC4]/20 rounded-lg">
                      <div className="flex items-center gap-2 mb-2">
                        <DollarSign className="w-5 h-5 text-[#4D89B0]" />
                        <span className="text-sm text-muted-foreground">Total Pool</span>
                      </div>
                      <p className="text-2xl font-bold">{formatAmount(marketInfo[0])} USDC</p>
                    </div>
                    <div className="p-4 bg-[#E8DCC4]/20 rounded-lg">
                      <div className="flex items-center gap-2 mb-2">
                        <Users className="w-5 h-5 text-[#4D89B0]" />
                        <span className="text-sm text-muted-foreground">Accumulated Fees</span>
                      </div>
                      <p className="text-2xl font-bold">{formatAmount(marketInfo[1])} USDC</p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Column - Betting Interface */}
          <div className="lg:col-span-1">
            <Card className="bg-white/80 border-[#E8DCC4]/30 sticky top-4">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="w-5 h-5" />
                  Place Prediction
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {!isConnected ? (
                  <div className="text-center py-6">
                    <p className="mb-4 text-muted-foreground">Connect wallet to participate</p>
                    <ConnectWallet />
                  </div>
                ) : (
                  <>
                    {/* User's Position */}
                    {userPredictionInfo && userPredictionInfo[0] > 0n && (
                      <Alert>
                        <Trophy className="w-4 h-4" />
                        <AlertDescription>
                          <div className="space-y-1">
                            <p className="font-semibold">Your Position</p>
                            <p className="text-sm">Stake: {formatAmount(userPredictionInfo[0])} USDC</p>
                            <p className="text-sm">Can Claim: {userPredictionInfo[1] ? 'Yes' : 'No'}</p>
                          </div>
                        </AlertDescription>
                      </Alert>
                    )}

                    {/* Balance */}
                    <div className="text-sm text-muted-foreground">
                      Your USDC Balance: {formatAmount(usdcBalance || 0)} USDC
                    </div>

                    {/* Betting Form */}
                    {isDuring && (
                      <div className="space-y-3">
                        {/* Choice Selection */}
                        <div>
                          <label className="text-sm font-medium mb-2 block">
                            Select Your Prediction
                          </label>
                          <div className="space-y-2">
                            {choices.map((choice, index) => (
                              <button
                                key={index}
                                onClick={() => setSelectedChoiceIndex(index)}
                                className={`w-full p-3 rounded-lg border-2 transition-all text-left ${
                                  selectedChoiceIndex === index
                                    ? 'border-[#4D89B0] bg-[#4D89B0]/10 font-semibold'
                                    : 'border-gray-200 hover:border-[#4D89B0]/50'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <span>{choice}</span>
                                  {selectedChoiceIndex === index && (
                                    <CheckCircle className="w-5 h-5 text-[#4D89B0]" />
                                  )}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Amount Input */}
                        <div>
                          <label className="text-sm font-medium mb-1 block">
                            Stake Amount (USDC)
                          </label>
                          <Input
                            type="number"
                            min="0"
                            step="0.000001"
                            placeholder="Amount to stake"
                            value={stakeAmount}
                            onChange={(e) => setStakeAmount(e.target.value)}
                          />
                        </div>

                        {/* Action Buttons */}
                        {needsApproval() ? (
                          <Button
                            className="w-full"
                            onClick={handleApprove}
                            disabled={!stakeAmount || isTxPending || isConfirming}
                          >
                            {isTxPending || isConfirming ? (
                              <>
                                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                Approving...
                              </>
                            ) : (
                              'Approve USDC'
                            )}
                          </Button>
                        ) : (
                          <Button
                            className="w-full"
                            onClick={handleMakePrediction}
                            disabled={selectedChoiceIndex === null || !stakeAmount || !fheInstance || isTxPending || isConfirming}
                          >
                            {isTxPending || isConfirming ? (
                              <>
                                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                Processing...
                              </>
                            ) : (
                              'Make Prediction'
                            )}
                          </Button>
                        )}
                      </div>
                    )}

                    {/* Cancel/Claim Buttons */}
                    {userPredictionInfo && userPredictionInfo[0] > 0n && (
                      <div className="space-y-2 pt-2 border-t">
                        {isDuring && (
                          <Button
                            variant="outline"
                            className="w-full"
                            onClick={handleCancelPrediction}
                            disabled={isTxPending || isConfirming}
                          >
                            Cancel Prediction (1% fee)
                          </Button>
                        )}
                        {userPredictionInfo[1] && (
                          <Button
                            variant="default"
                            className="w-full"
                            onClick={handleClaimWinnings}
                            disabled={isTxPending || isConfirming}
                          >
                            <Trophy className="w-4 h-4 mr-2" />
                            Claim Winnings
                          </Button>
                        )}
                      </div>
                    )}

                    {/* Messages */}
                    {betMessage && (
                      <Alert className={betMessageType === 'success' ? 'border-green-500' : 'border-red-500'}>
                        <AlertDescription className={betMessageType === 'success' ? 'text-green-600' : 'text-red-600'}>
                          {betMessage}
                        </AlertDescription>
                      </Alert>
                    )}

                    {!isDuring && isBeforeStart && (
                      <Alert>
                        <AlertDescription>
                          Betting will start on {new Date(pStart * 1000).toLocaleString()}
                        </AlertDescription>
                      </Alert>
                    )}

                    {!isDuring && isAfter && (
                      <Alert>
                        <AlertDescription>
                          Betting period has ended. Wait for results reveal to claim winnings.
                        </AlertDescription>
                      </Alert>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </SepoliaNetworkGuard>
  );
}
