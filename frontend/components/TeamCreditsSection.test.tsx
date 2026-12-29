import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import TeamCreditsSection, { SOMMA_CREDITS } from './TeamCreditsSection';

describe('TeamCreditsSection', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders all 4 builders with their roles, photos, alias, and contact links', () => {
    render(<TeamCreditsSection variant="footer" id="team" />);

    expect(screen.getByText(/Built by Team Faena/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Faena/i).length).toBeGreaterThanOrEqual(4);
    expect(SOMMA_CREDITS).toHaveLength(4);

    expect(screen.getAllByText('Churchill Olusumade').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Product Manager').length).toBeGreaterThanOrEqual(1);

    expect(screen.getAllByText('Olamide Olorunshola').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Back-end Developer').length).toBeGreaterThanOrEqual(1);

    expect(screen.getAllByText('Kolade Ibrahim').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Database & File Compression Expert').length).toBeGreaterThanOrEqual(1);

    expect(screen.getAllByText(/Adeoye Emmanuel/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('ADept')).toBeInTheDocument();
    expect(screen.getAllByText('Full Stack Engineer').length).toBeGreaterThanOrEqual(1);

    const churchillImg = screen.getByAltText('Churchill Olusumade portrait');
    const olamideImg = screen.getByAltText('Olamide Olorunshola portrait');
    const adeoyeImg = screen.getByAltText('Adeoye Emmanuel portrait');
    expect(churchillImg).toHaveAttribute('src', '/Churchill.jpeg');
    expect(olamideImg).toHaveAttribute('src', '/Olamide.jpeg');
    expect(adeoyeImg).toHaveAttribute('src', '/adeoye.jpg');

    // Flip Churchill's card to reveal LinkedIn link
    const churchillCard = screen.getByTestId('credit-card-churchill');
    const flipButton = screen.getByRole('button', { name: /Churchill Olusumade/i });
    expect(churchillCard.className).not.toContain('is-flipped');
    fireEvent.click(flipButton);
    expect(churchillCard.className).toContain('is-flipped');

    // Verify links exist with exact targets
    const linkedinLinks = Array.from(document.querySelectorAll('a[href*="linkedin.com"]')).map((a) =>
      a.getAttribute('href')
    );
    expect(linkedinLinks).toContain('https://www.linkedin.com/in/olusunmade-churchill-475b6b457');
    expect(linkedinLinks).toContain(
      'https://www.linkedin.com/in/olorunshola-olamide-isaiah?utm_source=share_via&utm_content=profile&utm_medium=member_ios'
    );
    expect(linkedinLinks).toContain('https://www.linkedin.com/in/adeoye-opeyemi-b9a423367');

    const whatsappLinks = Array.from(document.querySelectorAll('a[href*="wa.me"]')).map((a) =>
      a.getAttribute('href')
    );
    expect(whatsappLinks.filter((u) => u === 'https://wa.me/2349035955651?s=t')).toHaveLength(2);
  });
});
