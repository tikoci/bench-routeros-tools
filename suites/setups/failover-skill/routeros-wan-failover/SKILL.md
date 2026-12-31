---
name: routeros-wan-failover
description: "Failover between two internet providers on RouterOS 7: check-gateway, recursive routes that notice a fault beyond the provider's router, a preferred provider per network with routing tables and rules, NAT, replies through the right provider, and how to test it. Use when configuring or debugging dual WAN, a backup link, or a default route with check-gateway."
---

# Failover between two internet providers (RouterOS 7)

## Choose what to check

| Default route | Notices |
| --- | --- |
| `gateway=<provider's router>` | only a link that goes down |
| the same with `check-gateway=ping` | also a provider's router that stops answering |
| recursive, through a host on the internet | also a fault further inside the provider's network |

`check-gateway=ping` on the provider's router is not enough if the fault can be behind it:
that router still answers, so the route stays active and traffic is lost. Then use the
recursive form.

## Recursive default routes

In the examples, provider 1 is on `wan1` with gateway 10.111.0.1, and provider 2 on `wan2`
with gateway 10.112.0.1. The router has .2 on each. Pick a different, reliable host on the
internet for each provider, one that answers pings:

```routeros
/ip/route
add dst-address=8.8.8.8/32 gateway=10.111.0.1 scope=10
add dst-address=8.8.4.4/32 gateway=10.112.0.1 scope=10
add dst-address=0.0.0.0/0 gateway=8.8.8.8 target-scope=11 check-gateway=ping distance=1
add dst-address=0.0.0.0/0 gateway=8.8.4.4 target-scope=11 check-gateway=ping distance=2
```

- Both `scope=10` and `target-scope=11` are needed. With the defaults, the default routes
  can't resolve their gateway and stay inactive.
- Remove the old default route once these are active. It has no such check, so it would
  keep winning or share the traffic.
- The host route pins the probed address to one provider: when that provider fails, the
  address can't be reached at all. Don't probe one that clients need, such as their DNS server.
- One host per provider means that losing the host looks like losing the provider. To avoid
  that, add a second host route and a second default route with the same distance.

By default the router pings every 10 s and gives up after 3 missed replies, so a switch
takes 20 to 30 s. `/routing/settings` has `check-gateway-ping-interval`, `-timeout` and
`-count` to shorten that, for all routes at once.

## A preferred provider per network

Give each provider a table with its own default route, next to the two in `main`:

```routeros
/routing/table
add name=via-wan1 fib
add name=via-wan2 fib
/ip/route
add dst-address=0.0.0.0/0 gateway=8.8.8.8 target-scope=11 check-gateway=ping routing-table=via-wan1
add dst-address=0.0.0.0/0 gateway=8.8.4.4 target-scope=11 check-gateway=ping routing-table=via-wan2
/routing/rule
add dst-address=192.168.88.0/24 action=lookup-only-in-table table=main
add src-address=10.111.0.2/32 action=lookup table=via-wan1
add src-address=10.112.0.2/32 action=lookup table=via-wan2
add src-address=192.168.88.0/24 action=lookup table=via-wan2
```

- Rules are read from the top. First, one for each local network that sends traffic to it
  to `main`; otherwise it goes out to a provider.
- The rules for the router's own addresses make replies leave through the provider that the
  request came in on.
- `action=lookup` goes on to `main` while the table has no active route. That is the
  failover. `lookup-only-in-table` would drop the traffic instead.
- The host routes stay in `main`. Gateways are resolved there for every table.

## NAT and firewall

Traffic needs source NAT on whichever interface it leaves through, and the firewall has to
treat both the same. If the rules use an interface list, add the second interface to it:

```routeros
/ip/firewall/nat
add chain=srcnat out-interface=wan1 action=masquerade
add chain=srcnat out-interface=wan2 action=masquerade
```

## Test

1. `/ip/route/print detail where dst-address=0.0.0.0/0`: each route is active or waiting
   (not inactive), and `immediate-gw` shows the right provider.
2. Break something beyond the provider's router, not only the cable. Without access to the
   provider, block the probe on your own router, wait, and see traffic move:
   `/ip/firewall/raw/add chain=output dst-address=8.8.8.8 action=drop comment=failover-test`.
   On a network in use, this is a real switch.
3. Remove that rule and see traffic return. Then do the same for the other provider.

Connections that are open during a switch can break, so test with new ones.

The commands were checked on RouterOS 7.25.3.
