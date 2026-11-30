import type { RefObject } from 'react'
import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(useGSAP, ScrollTrigger)

export function useLandingMotion(page: RefObject<HTMLDivElement | null>) {
  useGSAP(() => {
    const media = gsap.matchMedia()

    media.add('(prefers-reduced-motion: no-preference)', () => {
      const intro = gsap.timeline({ defaults: { duration: 0.62, ease: 'power3.out' } })

      intro
        .from('.landing-rule', { scaleX: 0, duration: 0.72, clearProps: 'transform' }, 0)
        .from('.landing-eyebrow', { opacity: 0, x: -10, duration: 0.38, clearProps: 'opacity,transform' }, 0.05)
        .from('.landing-title-line > span', { yPercent: 112, stagger: 0.095, clearProps: 'transform' }, 0.12)
        .from('.landing-intro > *', { opacity: 0, y: 12, stagger: 0.07, clearProps: 'opacity,transform' }, 0.28)
        .from('.landing-showcase-caption > :is(span, button)', { opacity: 0, duration: 0.4, clearProps: 'opacity' }, 0.37)
        .from('.showcase-workspace > .sample-frame', { clipPath: 'inset(0 100% 0 0)', clearProps: 'clipPath' }, 0.35)
        .from('.showcase-project', { opacity: 0, clearProps: 'opacity' }, 0.38)

      gsap.to('.showcase-workspace > .sample-frame', {
        '--film-crop': '79%',
        ease: 'none',
        scrollTrigger: {
          trigger: '.landing-showcase',
          start: 'center center',
          end: 'bottom top',
          scrub: 0.45,
        },
      })

      const collaboration = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: '.landing-collaboration',
          start: 'top 92%',
          end: 'top 31%',
          scrub: 0.45,
        },
      })

      collaboration
        .from('.collaboration-board .sample-frame', {
          clipPath: 'inset(0 16% 0 0)',
        }, 0)
        .from('.collaboration-sync-guide', { scaleY: 0, duration: 0.65 }, 0.18)

      const closing = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: '.landing-start',
          start: 'top 93%',
          end: 'clamp(bottom bottom)',
          scrub: 0.4,
        },
      })

      closing
        .from('.landing-end-rule', { scaleX: 0, duration: 0.72 }, 0)
        .from('.landing-start-steps svg', {
          opacity: 0.35, scale: 0.8, duration: 0.35, stagger: 0.12,
        }, 0.25)

      const finishIntro = () => {
        if (intro.isActive()) intro.progress(1)
      }

      const element = page.current
      element?.addEventListener('focusin', finishIntro)

      return () => element?.removeEventListener('focusin', finishIntro)
    }, page)

    return () => media.revert()
  }, { scope: page })
}
