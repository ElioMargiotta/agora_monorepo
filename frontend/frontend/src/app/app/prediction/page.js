"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAccount } from 'wagmi';
import { useQuery } from '@tanstack/react-query';
import { gql, request } from 'graphql-request';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, TrendingUp, DollarSign, Users } from 'lucide-react';
import { ConnectWallet } from '@/components/wallet/ConnectWallet';
import { SepoliaNetworkGuard } from '@/components/ui/SepoliaNetworkGuard';
import Link from 'next/link';

const SUBGRAPH_URL = process.env.NEXT_PUBLIC_SUBGRAPH_URL;
const MOCK_USDC_ADDRESS = process.env.NEXT_PUBLIC_MOCK_USDC_ADDRESS;

// GraphQL query to get all proposals with prediction markets enabled
const GET_PREDICTION_MARKETS = gql`
  query GetPredictionMarkets {
    proposalCreateds(
      where: { 
        p_predictionMarketEnabled: true
      }
      orderBy: blockTimestamp
      orderDirection: desc
      first: 100
    ) {
      id
      proposal
      p_spaceId
      p_title
      p_bodyURI
      p_choices
      p_includeAbstain
      p_predictionMarketEnabled
      p_predictionToken
      p_start
      p_end
      blockTimestamp
    }
    predictionMades {
      id
      user
      amount
      blockTimestamp
    }
    predictionCancelleds {
      id
      user
      refundAmount
      fee
      blockTimestamp
    }
    winningsClaimeds {
      id
      user
      amount
      blockTimestamp
    }
  }
`;

export default function PredictionMarketPage() {
  const router = useRouter();
  const { address, isConnected } = useAccount();

  // Fetch prediction markets from subgraph
  const { data: marketsData, isLoading: marketsLoading, error: marketsError } = useQuery({
    queryKey: ['predictionMarkets'],
    queryFn: async () => {
      const data = await request(SUBGRAPH_URL, GET_PREDICTION_MARKETS);
      return data;
    },
    refetchInterval: 10000, // Refetch every 10 seconds
  });

  // Log any errors
  useEffect(() => {
    if (marketsError) {
      console.error('Markets query error:', marketsError);
    }
  }, [marketsError]);

  // Format proposals for table display
  const formattedProposals = marketsData?.proposalCreateds?.map(proposal => ({
    ...proposal,
    proposalId: proposal.proposal,
    spaceId: proposal.p_spaceId
  })) || [];

  // Custom ProposalRow component for prediction markets
  const PredictionProposalRow = ({ proposal }) => {
    
    const formatDate = (timestamp) => {
      return new Date(Number(timestamp) * 1000).toLocaleDateString();
    };

    const getProposalStatus = (proposal) => {
      const now = Math.floor(Date.now() / 1000);
      if (proposal.p_start <= now && proposal.p_end > now) {
        return 'active';
      }
      return 'closed';
    };

    const getStatusBadge = (status) => {
      if (status === 'active') {
        return (
          <Badge className="bg-green-100 text-green-800 hover:bg-green-100">
            Active
          </Badge>
        );
      }
      return (
        <Badge variant="secondary">
          Closed
        </Badge>
      );
    };

    const status = getProposalStatus(proposal);

    return (
      <tr 
        className="hover:bg-[#4D89B0]/10 cursor-pointer transition-colors"
        onClick={() => router.push(`/app/prediction/${proposal.proposal}`)}
      >
        <td className="px-4 lg:px-6 py-4 whitespace-nowrap">
          <div>
            <div className="text-sm font-medium text-black line-clamp-2 max-w-xs">
              {proposal.p_title}
            </div>
            <div className="text-sm text-[#4D89B0]/70">
              {proposal.p_choices?.join(' • ')}
            </div>
          </div>
        </td>
        <td className="px-6 py-4 whitespace-nowrap">
          {getStatusBadge(status)}
        </td>
        <td className="px-6 py-4 whitespace-nowrap text-sm text-black">
          <div className="flex items-center gap-1">
            <Users className="h-4 w-4 text-[#4D89B0]/60" />
            {proposal.p_choices?.length || 0} choices
          </div>
        </td>
        <td className="px-6 py-4 whitespace-nowrap text-sm text-black">
          <div className="flex items-center gap-1">
            <DollarSign className="h-4 w-4 text-[#4D89B0]/60" />
            {proposal.p_predictionToken?.slice(0, 6)}...{proposal.p_predictionToken?.slice(-4)}
          </div>
        </td>
        <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
          <Link href={`/app/prediction/${proposal.proposal}`}>
            <Button variant="ghost" size="sm" className="text-black hover:text-white border border-[#4D89B0] hover:bg-[#4D89B0]">
              <TrendingUp className="h-4 w-4" />
            </Button>
          </Link>
        </td>
      </tr>
    );
  };

  return (
    <SepoliaNetworkGuard>
      <div className="container mx-auto py-8 px-4">
        <div className="mb-8">
          <h1 className="text-4xl font-bold mb-2">Prediction Markets</h1>
          <p className="text-muted-foreground">
            Stake USDC on encrypted predictions. Winners split the pool proportionally.
          </p>
        </div>

        {!isConnected ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <TrendingUp className="w-16 h-16 text-muted-foreground mb-4" />
              <p className="text-lg mb-4">Connect your wallet to participate in prediction markets</p>
              <ConnectWallet />
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Custom Table */}
            <Card className="bg-white/80 border-[#E8DCC4]/30">
              <CardHeader>
                <CardTitle className="text-black">Active Prediction Markets</CardTitle>
                <CardDescription>Click on any proposal to place a prediction</CardDescription>
              </CardHeader>
              <CardContent>
                {marketsLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="w-8 h-8 animate-spin" />
                    <p className="ml-4">Loading prediction markets...</p>
                  </div>
                ) : formattedProposals.length === 0 ? (
                  <div className="text-center py-12">
                    <TrendingUp className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                    <p className="text-muted-foreground">No prediction markets available yet</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto -mx-6 px-6">
                    <div className="inline-block min-w-full align-middle">
                      <table className="min-w-full divide-y divide-[#E8DCC4]/30">
                        <thead className="bg-[#E8DCC4]/10">
                          <tr>
                            <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-black uppercase tracking-wider">
                              Proposal
                            </th>
                            <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-black uppercase tracking-wider">
                              Status
                            </th>
                            <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-black uppercase tracking-wider">
                              Choices
                            </th>
                            <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-black uppercase tracking-wider">
                              Token
                            </th>
                            <th className="px-4 lg:px-6 py-3 text-right text-xs font-medium text-black uppercase tracking-wider">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-[#E8DCC4]/30">
                          {formattedProposals.map((proposal) => (
                            <PredictionProposalRow key={proposal.id} proposal={proposal} />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </SepoliaNetworkGuard>
  );
}
