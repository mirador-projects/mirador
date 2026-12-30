//! Local IPv4 discovery for user-facing origins.
//!
//! Binding `0.0.0.0` only means "every IPv4 interface"; a printed URL needs a
//! concrete address a client can open. This module enumerates active IPv4
//! interfaces, picks a stable primary address, and leaves every other bind
//! host untouched. No packets are sent: the route lookup only asks the OS which
//! source address it would use for an IPv4 destination.

use std::net::{IpAddr, Ipv4Addr, UdpSocket};

/// Destination used only for a UDP route lookup; connecting a UDP socket does
/// not transmit a packet.
const ROUTE_PROBE: &str = "8.8.8.8:80";

/// One IPv4 address attached to an interface, exposed for deterministic
/// selection tests without touching the host's real interfaces.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ipv4Interface {
    pub name: String,
    pub index: Option<u32>,
    pub ip: Ipv4Addr,
    pub up: bool,
    pub loopback: bool,
    pub point_to_point: bool,
    pub link_local: bool,
}

/// Returned when a wildcard bind cannot produce a concrete IPv4 URL.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NoIpv4;

impl std::fmt::Display for NoIpv4 {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到")
    }
}

impl std::error::Error for NoIpv4 {}

/// Host used in printed origins. Only `0.0.0.0` is rewritten; explicit
/// addresses, hostnames and IPv6 literals pass through unchanged.
pub fn resolve_output_host(bind_host: &str) -> Result<String, NoIpv4> {
    if bind_host != "0.0.0.0" {
        return Ok(bind_host.to_string());
    }
    server_ipv4().map(|ip| ip.to_string()).ok_or(NoIpv4)
}

/// Whether binding this host only reaches loopback (so no LAN warning is due).
pub fn is_loopback_host(bind_host: &str) -> bool {
    let trimmed = bind_host.trim();
    if trimmed.eq_ignore_ascii_case("localhost") {
        return true;
    }
    trimmed
        .parse::<IpAddr>()
        .map(|ip| ip.is_loopback())
        .unwrap_or(false)
}

/// Pick the server's primary non-loopback IPv4 address, if one exists.
pub fn server_ipv4() -> Option<Ipv4Addr> {
    let interfaces = enumerate_ipv4();
    select_ipv4(&interfaces, default_route_ipv4())
}

fn tier(interface: &Ipv4Interface) -> u8 {
    if interface.link_local || interface.ip.is_link_local() {
        2
    } else if interface.point_to_point {
        1
    } else {
        0
    }
}

/// Selection order: active non-loopback IPv4 only; prefer non-link-local
/// physical interfaces, then point-to-point/VPN interfaces, then link-local.
/// Within a tier prefer the default-route source address, otherwise the lowest
/// interface index, name and address for a stable result.
pub fn select_ipv4(interfaces: &[Ipv4Interface], preferred: Option<Ipv4Addr>) -> Option<Ipv4Addr> {
    for wanted_tier in 0..=2 {
        let mut candidates: Vec<&Ipv4Interface> = interfaces
            .iter()
            .filter(|interface| {
                interface.up
                    && !interface.loopback
                    && !interface.ip.is_loopback()
                    && !interface.ip.is_unspecified()
                    && !interface.ip.is_multicast()
                    && !interface.ip.is_broadcast()
                    && tier(interface) == wanted_tier
            })
            .collect();
        if candidates.is_empty() {
            continue;
        }
        if let Some(preferred) = preferred
            && let Some(found) = candidates
                .iter()
                .find(|interface| interface.ip == preferred)
        {
            return Some(found.ip);
        }
        candidates.sort_by_key(|interface| {
            (
                interface.index.unwrap_or(u32::MAX),
                interface.name.clone(),
                interface.ip,
            )
        });
        return candidates.first().map(|interface| interface.ip);
    }
    None
}

fn default_route_ipv4() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect(ROUTE_PROBE).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => Some(ip),
        _ => None,
    }
}

#[cfg(unix)]
fn enumerate_ipv4() -> Vec<Ipv4Interface> {
    use std::ffi::{CStr, CString};

    let mut list = Vec::new();
    let mut head: *mut libc::ifaddrs = std::ptr::null_mut();
    // SAFETY: getifaddrs writes a valid list head on success; it is freed below.
    if unsafe { libc::getifaddrs(&mut head) } != 0 {
        return list;
    }
    let mut cursor = head;
    while !cursor.is_null() {
        // SAFETY: cursor is a node in the list returned by getifaddrs.
        let entry = unsafe { &*cursor };
        if !entry.ifa_addr.is_null()
            // SAFETY: ifa_addr points to a sockaddr whose family we read first.
            && i32::from(unsafe { (*entry.ifa_addr).sa_family }) == libc::AF_INET
            && !entry.ifa_name.is_null()
        {
            // SAFETY: AF_INET addresses have sockaddr_in layout.
            let addr = unsafe { &*(entry.ifa_addr as *const libc::sockaddr_in) };
            let ip = Ipv4Addr::from(addr.sin_addr.s_addr.to_ne_bytes());
            let flags = entry.ifa_flags as u32;
            // SAFETY: ifa_name is a NUL-terminated C string for this entry.
            let name = unsafe { CStr::from_ptr(entry.ifa_name) }
                .to_string_lossy()
                .into_owned();
            let index = CString::new(name.as_str()).ok().and_then(|name| {
                // SAFETY: name is a valid NUL-terminated interface name.
                let index = unsafe { libc::if_nametoindex(name.as_ptr()) };
                (index != 0).then_some(index)
            });
            list.push(Ipv4Interface {
                name,
                index,
                ip,
                up: flags & libc::IFF_UP as u32 != 0,
                loopback: flags & libc::IFF_LOOPBACK as u32 != 0,
                point_to_point: flags & libc::IFF_POINTOPOINT as u32 != 0,
                link_local: ip.is_link_local(),
            });
        }
        cursor = entry.ifa_next;
    }
    // SAFETY: frees the list returned by getifaddrs.
    unsafe { libc::freeifaddrs(head) };
    list
}

#[cfg(windows)]
fn enumerate_ipv4() -> Vec<Ipv4Interface> {
    use windows_sys::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST,
        GetAdaptersAddresses, IF_TYPE_PPP, IF_TYPE_PPPMULTILINKBUNDLE, IF_TYPE_SOFTWARE_LOOPBACK,
        IF_TYPE_TUNNEL, IP_ADAPTER_ADDRESSES_LH,
    };
    use windows_sys::Win32::NetworkManagement::Ndis::IfOperStatusUp;
    use windows_sys::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};

    fn wide_to_string(ptr: *const u16) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        // SAFETY: FriendlyName is a NUL-terminated UTF-16 string owned by the
        // adapter list while it is alive.
        while unsafe { *ptr.add(len) } != 0 {
            len += 1;
        }
        // SAFETY: the loop found the terminator within the same string.
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(ptr, len) })
    }

    let mut list = Vec::new();
    let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
    let mut size: u32 = 0;
    // SAFETY: a null output buffer with size 0 asks for the required size.
    let first = unsafe {
        GetAdaptersAddresses(
            AF_INET as u32,
            flags,
            std::ptr::null(),
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if first != ERROR_BUFFER_OVERFLOW || size == 0 {
        return list;
    }
    // Vec<u64> keeps the buffer aligned for IP_ADAPTER_ADDRESSES_LH pointers.
    let words = (size as usize).div_ceil(8);
    let mut buffer = vec![0u64; words];
    let mut size = (words * 8) as u32;
    // SAFETY: the buffer is aligned and at least the size the OS requested.
    let status = unsafe {
        GetAdaptersAddresses(
            AF_INET as u32,
            flags,
            std::ptr::null(),
            buffer.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>(),
            &mut size,
        )
    };
    if status != 0 {
        return list;
    }
    let mut adapter = buffer.as_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
    while !adapter.is_null() {
        // SAFETY: adapter points into the buffer filled by GetAdaptersAddresses.
        let entry = unsafe { &*adapter };
        // SAFETY: the union's first member holds the interface index.
        let index = unsafe { entry.Anonymous1.Anonymous.IfIndex };
        let name = wide_to_string(entry.FriendlyName as *const u16);
        let if_type = entry.IfType;
        let point_to_point = matches!(
            if_type,
            IF_TYPE_PPP | IF_TYPE_TUNNEL | IF_TYPE_PPPMULTILINKBUNDLE
        );
        let loopback = if_type == IF_TYPE_SOFTWARE_LOOPBACK;
        let mut unicast = entry.FirstUnicastAddress;
        while !unicast.is_null() {
            // SAFETY: unicast points into the same adapter list.
            let address = unsafe { &*unicast };
            let sockaddr = address.Address.lpSockaddr;
            if !sockaddr.is_null()
                && address.Address.iSockaddrLength >= std::mem::size_of::<SOCKADDR_IN>() as i32
            {
                // SAFETY: an AF_INET socket address has sockaddr_in layout;
                // the length was checked above.
                let sa = unsafe { &*(sockaddr.cast::<SOCKADDR_IN>()) };
                if sa.sin_family == AF_INET {
                    // SAFETY: reading the IPv4 union member is valid for AF_INET.
                    let ip = Ipv4Addr::from(unsafe { sa.sin_addr.S_un.S_addr }.to_ne_bytes());
                    list.push(Ipv4Interface {
                        name: name.clone(),
                        index: Some(index),
                        ip,
                        up: entry.OperStatus == IfOperStatusUp,
                        loopback: loopback || ip.is_loopback(),
                        point_to_point,
                        link_local: ip.is_link_local(),
                    });
                }
            }
            unicast = address.Next;
        }
        adapter = entry.Next;
    }
    list
}

#[cfg(not(any(unix, windows)))]
fn enumerate_ipv4() -> Vec<Ipv4Interface> {
    Vec::new()
}
