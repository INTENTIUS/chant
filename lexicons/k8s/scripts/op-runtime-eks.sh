#!/usr/bin/env bash
# The EKS cluster that src/op/runtime.eks.e2e.test.ts runs on (#5718).
#
#   op-runtime-eks.sh up     make it, about 15 minutes
#   op-runtime-eks.sh down   delete all of it, and list anything left
#
# It costs money while it exists: one EKS control plane and one t3.medium.
# A person starts it. Nothing in CI does.
#
# Needs eksctl, kubectl and the aws CLI signed in to an account for tests.
# KUBECONFIG names the file the cluster's context is written to.
#
# Everything is named chant-op-rt-k8s and tagged chant:test=op-runtime. eksctl
# makes the VPC, the roles and the OIDC provider with CloudFormation, so
# deleting the cluster deletes them.
set -euo pipefail

NAME=chant-op-rt-k8s
export AWS_REGION="${AWS_REGION:-us-east-2}" AWS_PAGER=""
: "${KUBECONFIG:?name a kubeconfig file for this cluster, apart from your own}"

config() {
  cat <<YAML
apiVersion: eksctl.io/v1alpha5
kind: ClusterConfig
metadata:
  name: $NAME
  region: $AWS_REGION
  tags: { "chant:test": op-runtime }
vpc:
  nat: { gateway: Disable }
addonsConfig: { autoApplyPodIdentityAssociations: false }
addons:
  - { name: vpc-cni }
  - { name: coredns }
  - { name: kube-proxy }
  - { name: eks-pod-identity-agent }
iam:
  withOIDC: true
  serviceAccounts:
    - metadata: { name: runner, namespace: chant-runs }
      attachPolicy: &repository
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Action: ["codecommit:GitPull", "codecommit:GitPush"]
            Resource: "arn:aws:codecommit:$AWS_REGION:*:$NAME"
  podIdentityAssociations:
    - namespace: chant-runs
      serviceAccountName: runner-pod-identity
      createServiceAccount: true
      permissionPolicy: *repository
managedNodeGroups:
  - name: runs
    instanceType: t3.medium
    desiredCapacity: 1
    minSize: 1
    maxSize: 1
    volumeSize: 20
    tags: { "chant:test": op-runtime }
YAML
}

left() {
  echo "clusters:";      aws eks list-clusters --query "clusters[?@=='$NAME']" --output text
  echo "stacks:";        aws cloudformation describe-stacks --query "Stacks[?contains(StackName, '$NAME')].[StackName,StackStatus]" --output text
  echo "repositories:";  aws codecommit list-repositories --query "repositories[?repositoryName=='$NAME'].repositoryName" --output text
  echo "roles:";         aws iam list-roles --query "Roles[?contains(RoleName, '$NAME')].RoleName" --output text
  echo "policies:";      aws iam list-policies --scope Local --query "Policies[?contains(PolicyName, '$NAME')].PolicyName" --output text
  echo "tagged:";        aws resourcegroupstaggingapi get-resources --tag-filters "Key=alpha.eksctl.io/cluster-name,Values=$NAME" --query "ResourceTagMappingList[].ResourceARN" --output text | sed -E 's/:[0-9]{12}:/:<account-id>:/g'
  echo "volumes:";       aws ec2 describe-volumes --filters "Name=tag:eks:cluster-name,Values=$NAME" --query "Volumes[].[VolumeId,State]" --output text
  echo "log groups:";    aws logs describe-log-groups --log-group-name-prefix "/aws/eks/$NAME" --query "logGroups[].logGroupName" --output text
}

case "${1:-}" in
  up)
    aws codecommit create-repository --repository-name "$NAME" --tags "chant:test=op-runtime" --query repositoryMetadata.cloneUrlHttp --output text
    config | eksctl create cluster -f - --kubeconfig "$KUBECONFIG"
    ;;
  down)
    aws codecommit delete-repository --repository-name "$NAME" --query repositoryId --output text
    # The OIDC provider's address is in the cluster, so read it before the cluster goes.
    issuer=$(aws eks describe-cluster --name "$NAME" --query cluster.identity.oidc.issuer --output text)
    eksctl delete cluster --name "$NAME" --region "$AWS_REGION" --wait --disable-nodegroup-eviction
    echo "OIDC providers:"; aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[?ends_with(Arn, '${issuer##*/}')].Arn" --output text
    left
    ;;
  left) left ;;
  *) echo "usage: $0 up|down|left" >&2; exit 2 ;;
esac
